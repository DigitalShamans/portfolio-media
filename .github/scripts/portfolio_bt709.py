"""Prepare the private full-range 10-bit SDR base for avifgainmaputil combine."""
import math
from pathlib import Path


def write_base(path, srgb, cb=0.0, cr=0.0, neutral_cb=None, neutral_cr=None):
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
    if neutral_cb is not None or neutral_cr is not None:
        if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (neutral_cb, neutral_cr)):
            raise ValueError('Expected two finite near-neutral chroma offsets')
        # A continuous colour response shared by every pixel. The two endpoints
        # compensate compression error at grey and at a 32/255 RGB channel spread.
        spread = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)
        weight = np.minimum(spread * (255 / 32), 1.0)
        cb = neutral_cb + weight * (cb - neutral_cb)
        cr = neutral_cr + weight * (cr - neutral_cr)
    with Path(path).open('xb') as f:
        f.write(f'YUV4MPEG2 W{w} H{h} F1:1 Ip A1:1 C444p10 XYSCSS=444P10 XCOLORRANGE=FULL\nFRAME\n'.encode('ascii'))
        for plane in (y*1023, (b-y)*(1023/(2*(1-0.0722)))+512+cb,
                      (r-y)*(1023/(2*(1-0.2126)))+512+cr):
            np.rint(plane).clip(0, 1023).astype('<u2').tofile(f)


if __name__ == '__main__':
    raise SystemExit("Use portfolio_avif.py for automatic encoding and colour correction.")
