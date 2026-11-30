"""스마트스토어 상세설명 업로드 도구 (네이버 커머스API)

API 호출 IP로 등록된 컴퓨터(사무실)에서만 실행됩니다.
필요: pip install bcrypt
인증 정보: 같은 폴더 위치(저장소 맨 위)에 naver.env 파일을 만들고 두 줄을 적습니다 (커밋되지 않음)
  NAVER_CLIENT_ID=애플리케이션 ID
  NAVER_CLIENT_SECRET=애플리케이션 시크릿

사용법:
  python tools/naver_upload.py token                      # 연결 확인
  python tools/naver_upload.py backup all                 # 모든 상품의 현재 상세설명을 backups_naver/<상품번호>.json에 저장
  python tools/naver_upload.py videos                     # 백업을 보고 동영상이 있는 상품 목록을 naver_videos.csv로 저장
  python tools/naver_upload.py upload <자료폴더> <상품번호...>   # 동영상 없는 상품만 상세설명 교체 (all 가능)
      <자료폴더>: 보내 드린 압축 파일을 푼 폴더 (안에 '상품번호_상품명' 폴더들이 있음)
  python tools/naver_upload.py restore <상품번호...>       # 백업으로 되돌리기
"""
import base64
import csv
import glob
import json
import mimetypes
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API = 'https://api.commerce.naver.com/external'
BACKUP_DIR = os.path.join(ROOT, 'backups_naver')
TOKEN = {}

# 상세설명에 이런 흔적이 있으면 동영상이 있는 상품으로 봄
VIDEO_PAT = re.compile(r'youtube|youtu\.be|tv\.naver|<iframe|<video|se-video|__se_module_data[^>]*video|"video"', re.I)


def env():
    vals = dict(os.environ)
    f = os.path.join(ROOT, 'naver.env')
    if os.path.exists(f):
        for line in open(f, encoding='utf-8'):
            if '=' in line and not line.strip().startswith('#'):
                k, v = line.strip().split('=', 1)
                vals.setdefault(k.strip(), v.strip())
    cid, sec = vals.get('NAVER_CLIENT_ID'), vals.get('NAVER_CLIENT_SECRET')
    if not cid or not sec:
        sys.exit('naver.env 파일에 NAVER_CLIENT_ID, NAVER_CLIENT_SECRET을 적어 주세요.')
    return cid, sec


def http(method, url, body=None, headers=None, retry=3):
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    for i in range(retry):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                t = r.read().decode()
                return json.loads(t) if t else {}
        except urllib.error.HTTPError as e:
            msg = e.read().decode()[:800]
            if e.code == 429 and i < retry - 1:  # 너무 빠름 → 잠깐 쉬고 다시
                time.sleep(2 + i * 2)
                continue
            raise RuntimeError(f'{method} {url} → {e.code} {msg}')


def token():
    if TOKEN.get('exp', 0) > time.time() + 60:
        return TOKEN['v']
    import bcrypt
    cid, sec = env()
    ts = str(int(time.time() * 1000))
    sign = base64.b64encode(bcrypt.hashpw(f'{cid}_{ts}'.encode(), sec.encode())).decode()
    form = urllib.parse.urlencode({'client_id': cid, 'timestamp': ts, 'client_secret_sign': sign,
                                   'grant_type': 'client_credentials', 'type': 'SELF'}).encode()
    t = http('POST', f'{API}/v1/oauth2/token', form, {'Content-Type': 'application/x-www-form-urlencoded'})
    TOKEN.update(v=t['access_token'], exp=time.time() + int(t.get('expires_in', 3000)))
    return TOKEN['v']


def api(method, path, data=None):
    h = {'Authorization': f'Bearer {token()}', 'Content-Type': 'application/json;charset=UTF-8'}
    body = json.dumps(data, ensure_ascii=False).encode() if data is not None else None
    time.sleep(0.4)  # 호출 간격
    return http(method, f'{API}{path}', body, h)


def get_product(no):
    return api('GET', f'/v2/products/channel-products/{no}')


def all_numbers():
    f = os.path.join(ROOT, 'smartstore_map.csv')
    return [r['스마트스토어 상품번호'] for r in csv.DictReader(open(f, encoding='utf-8-sig'))]


def backup(no, force=False):
    os.makedirs(BACKUP_DIR, exist_ok=True)
    p = os.path.join(BACKUP_DIR, f'{no}.json')
    if os.path.exists(p) and not force:  # 처음 백업만 보관 (바꾸기 전 원본)
        return json.load(open(p, encoding='utf-8'))
    d = get_product(no)
    json.dump(d, open(p, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    return d


def has_video(d):
    return bool(VIDEO_PAT.search(d.get('originProduct', {}).get('detailContent') or ''))


def upload_images(files):
    urls = []
    for i in range(0, len(files), 10):  # 한 번에 10장까지
        b = uuid.uuid4().hex
        parts = []
        for f in files[i:i + 10]:
            ct = mimetypes.guess_type(f)[0] or 'image/jpeg'
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="imageFiles"; filename="{os.path.basename(f)}"\r\n'
                         f'Content-Type: {ct}\r\n\r\n'.encode() + open(f, 'rb').read() + b'\r\n')
        body = b''.join(parts) + f'--{b}--\r\n'.encode()
        time.sleep(0.4)
        r = http('POST', f'{API}/v1/product-images/upload', body,
                 {'Authorization': f'Bearer {token()}', 'Content-Type': f'multipart/form-data; boundary={b}'})
        urls += [x['url'] for x in r['images']]
    return urls


def detail_html(urls, text):
    # 모바일 '정상 노출' 조건: 네이버에 올린 이미지만, table·a·iframe 없음
    imgs = ''.join(f'<img src="{u}" alt="" style="display:block;width:100%;max-width:860px;margin:0 auto">' for u in urls)
    lines = [l for l in text.splitlines() if l.strip()]
    txt = ''.join(f'<p style="margin:0;font-size:14px;line-height:1.7;color:#777">{l.replace("&", "&amp;").replace("<", "&lt;")}</p>' for l in lines)
    return f'<div style="text-align:center">{imgs}</div><div style="max-width:860px;margin:24px auto 0;padding:0 16px;text-align:left">{txt}</div>'


def find_pack(root, no):
    hits = [d for d in glob.glob(os.path.join(root, '**', f'{no}_*'), recursive=True) if os.path.isdir(d)]
    if not hits:
        raise RuntimeError(f'{no}: 자료 폴더를 찾지 못했어요 ({root} 안에 "{no}_상품명" 폴더가 있어야 해요)')
    return hits[0]


def upload(root, no):
    d = backup(no)
    name = d['originProduct'].get('name', '')[:30]
    if has_video(d):
        print(f'{no} {name} → 동영상이 있어 건너뜀 (스마트에디터 ONE에서 직접 편집)')
        return
    pack = find_pack(root, no)
    files = sorted(glob.glob(os.path.join(pack, '[0-9][0-9].jpg')))
    text = open(os.path.join(pack, '텍스트.txt'), encoding='utf-8').read() if os.path.exists(os.path.join(pack, '텍스트.txt')) else ''
    urls = upload_images(files)
    cur = get_product(no)  # 최신 상태를 받아 상세설명만 바꿔서 보냄
    cur['originProduct']['detailContent'] = detail_html(urls, text)
    api('PUT', f'/v2/products/channel-products/{no}', cur)
    print(f'{no} {name} → 업로드 완료 (이미지 {len(urls)}장)')


def restore(no):
    p = os.path.join(BACKUP_DIR, f'{no}.json')
    old = json.load(open(p, encoding='utf-8'))
    cur = get_product(no)
    cur['originProduct']['detailContent'] = old['originProduct'].get('detailContent') or ''
    api('PUT', f'/v2/products/channel-products/{no}', cur)
    print(f'{no} 원래 상세설명으로 되돌림')


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cmd, args = sys.argv[1], sys.argv[2:]
    nums = lambda a: all_numbers() if a == ['all'] else a
    if cmd == 'token':
        token()
        print('연결 성공')
    elif cmd == 'backup':
        for no in nums(args):
            try:
                d = backup(no)
                print(no, d['originProduct'].get('name', '')[:30], '동영상 있음' if has_video(d) else '')
            except Exception as e:
                print(no, '실패', e)
    elif cmd == 'videos':
        rows = []
        for f in sorted(glob.glob(os.path.join(BACKUP_DIR, '*.json'))):
            d = json.load(open(f, encoding='utf-8'))
            if has_video(d):
                html = d['originProduct'].get('detailContent') or ''
                links = sorted(set(re.findall(r'https?://[^"\'\s<>]*(?:youtube|youtu\.be|tv\.naver)[^"\'\s<>]*', html)))
                rows.append([os.path.basename(f)[:-5], d['originProduct'].get('name', ''), ' '.join(links)])
        with open(os.path.join(ROOT, 'naver_videos.csv'), 'w', encoding='utf-8-sig', newline='') as fo:
            w = csv.writer(fo)
            w.writerow(['스마트스토어 상품번호', '상품명', '동영상 주소'])
            w.writerows(rows)
        print(f'동영상 있는 상품 {len(rows)}개 → naver_videos.csv')
    elif cmd == 'upload':
        root, rest = args[0], args[1:]
        for no in nums(rest):
            try:
                upload(root, no)
            except Exception as e:
                print(no, '실패', e)
    elif cmd == 'restore':
        for no in args:
            restore(no)
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main()
