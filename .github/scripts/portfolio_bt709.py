"""Prepare the private full-range 10-bit SDR base for avifgainmaputil combine."""
import argparse
import math
from pathlib import Path


def write_base(path, srgb, cb=0.0, cr=0.0):
    """Use a fresh, aligned float sRGB reference and cumulative Cb/Cr offsets in 10-bit codes."""
    import numpy as np
    if (srgb.ndim != 3 or srgb.shape[2] != 3 or not all(srgb.shape)
            or srgb.dtype.kind != 'f' or srgb.dtype.itemsize < 4
            or not np.isfinite(srgb).all() or srgb.min() < 0 or srgb.max() > 1):
        raise ValueError('Expected finite H x W x 3 float sRGB values in [0,1]')
    if not all(math.isfinite(x) for x in (cb, cr)):
        raise ValueError('Invalid chroma compensation')
    h, w, _ = srgb.shape
    r, g, b = srgb.astype(np.float64, copy=False).transpose(2, 0, 1)
    y = 0.2126*r + 0.7152*g + 0.0722*b
    with Path(path).open('xb') as f:
        f.write(f'YUV4MPEG2 W{w} H{h} F1:1 Ip A1:1 C444p10 XYSCSS=444P10 XCOLORRANGE=FULL\nFRAME\n'.encode('ascii'))
        for plane in (y*1023, (b-y)*(1023/(2*(1-0.0722)))+512+cb,
                      (r-y)*(1023/(2*(1-0.2126)))+512+cr):
            np.rint(plane).clip(0, 1023).astype('<u2').tofile(f)


if __name__ == '__main__':
    import numpy as np
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('srgb_npy', type=Path)
    parser.add_argument('base_y4m', type=Path)
    parser.add_argument('cb', type=float)
    parser.add_argument('cr', type=float)
    args = parser.parse_args()
    write_base(args.base_y4m, np.load(args.srgb_npy, allow_pickle=False), args.cb, args.cr)
