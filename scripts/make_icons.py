#!/usr/bin/env python3
"""用标准库生成应用图标 PNG（蓝底白勾）。

生成的 PNG 已提交进仓库（src-tauri/icons/），干净克隆可直接编译运行，
无需先跑本脚本。改图标设计时重跑本脚本，并把新 PNG 一起提交。
"""
import struct, zlib, os

def chunk(tag, data):
    c = struct.pack(">I", len(data)) + tag + data
    return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

def write_png(path, size):
    rows = []
    for y in range(size):
        row = bytearray(b"\x00")
        for x in range(size):
            # 圆角矩形背景
            m, r = size * 0.08, size * 0.2
            cx = min(max(x, m + r), size - m - r)
            cy = min(max(y, m + r), size - m - r)
            inside = (x - cx) ** 2 + (y - cy) ** 2 <= r * r if (x < m + r or x > size - m - r or y < m + r or y > size - m - r) else (m <= x <= size - m and m <= y <= size - m)
            # 对勾：两段线段距离
            def seg(px, py, ax, ay, bx, by):
                dx, dy = bx - ax, by - ay
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
                return ((px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2) ** 0.5
            s = size
            d = min(seg(x, y, .28*s, .54*s, .44*s, .70*s), seg(x, y, .44*s, .70*s, .74*s, .32*s))
            if inside and d < size * 0.045:
                row += bytes((255, 255, 255, 255))
            elif inside:
                row += bytes((37, 99, 235, 255))
            else:
                row += bytes((0, 0, 0, 0))
        rows.append(bytes(row))
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(b"".join(rows), 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)

os.makedirs("src-tauri/icons", exist_ok=True)
for size, name in [(512, "icon.png"), (128, "128x128.png"), (256, "128x128@2x.png"), (32, "32x32.png")]:
    write_png(f"src-tauri/icons/{name}", size)
print("icons generated")
