"""섹션 캡처(png)를 순서대로 NN.jpg로 저장. 너무 긴 이미지는 여백(한 가지 색으로만 된 가로줄)에서 나눔.
사용법: python3 split_tall.py <저장 폴더> <png...>
"""
import os
import sys

from PIL import Image, ImageStat

MAX_H = 2400  # 한 장 최대 높이(px)


def blank_row(im, y):
    # 거의 한 가지 색인 가로줄 (카드 그림자처럼 아주 옅은 차이는 허용)
    st = ImageStat.Stat(im.crop((0, y, im.width, y + 1)))
    return max(st.stddev) < 3


def cut_points(im):
    cuts, top = [], 0
    while im.height - top > MAX_H:
        target = top + MAX_H
        y = target
        # 목표 위치에서 위로 올라가며 여백 줄을 찾음 (못 찾으면 목표 위치에서 자름)
        while y > top + MAX_H // 2 and not blank_row(im, y):
            y -= 2
        if y <= top + MAX_H // 2:
            y = target
        cuts.append(y)
        top = y
    return cuts


def main():
    out, files = sys.argv[1], sys.argv[2:]
    n = 1
    for f in files:
        im = Image.open(f).convert('RGB')
        top = 0
        for y in cut_points(im) + [im.height]:
            im.crop((0, top, im.width, y)).save(os.path.join(out, f'{n:02d}.jpg'), quality=90)
            n += 1
            top = y
        os.remove(f)


if __name__ == '__main__':
    main()
