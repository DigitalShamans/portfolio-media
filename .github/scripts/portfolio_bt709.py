"""Prepare the private full-range 10-bit SDR base for avifgainmaputil combine."""
import math
from pathlib import Path


def write_base(path, srgb, cb=0.0, cr=0.0, neutral_cb=None, neutral_cr=None, *, blend=None):
    """Use a fresh, aligned float sRGB reference and cumulative Cb/Cr offsets in 10-bit codes."""
    import numpy as np
    if (srgb.ndim != 3 or srgb.shape[2] != 3 or not all(srgb.shape)
            or srgb.dtype.kind != 'f' or srgb.dtype.itemsize < 4
            or not np.isfinite(srgb).all() or srgb.min() < 0 or srgb.max() > 1):
        raise ValueError('Expected finite H x W x 3 float sRGB values in [0,1]')
    if not all(math.isfinite(x) for x in (cb, cr)):
        raise ValueError('Invalid chroma compensation')
    if blend is not None and (neutral_cb is None or neutral_cr is None):
        raise ValueError('A measured chroma blend needs both colour endpoints')
    h, w, _ = srgb.shape
    r, g, b = srgb.astype(np.float64, copy=False).transpose(2, 0, 1)
    y = 0.2126*r + 0.7152*g + 0.0722*b
    has_correction = any(x for x in (cb, cr, neutral_cb, neutral_cr)) or blend is not None
    if neutral_cb is not None or neutral_cr is not None:
        if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (neutral_cb, neutral_cr)):
            raise ValueError('Expected two finite near-neutral chroma offsets')
        # A continuous colour response shared by every pixel. The two endpoints
        # compensate compression error at grey and at a 32/255 RGB channel spread.
        spread = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)
        weight = np.minimum(spread * (255 / 32), 1.0)
        cb = neutral_cb + weight * (cb - neutral_cb)
        cr = neutral_cr + weight * (cr - neutral_cr)
        if blend is not None:
            parts = blend["secondParts"]
            first, second = blend["anchors"]
            if (blend["method"] != "ordered-chroma-blocks-v1" or type(parts) is not int or not 1 <= parts < 64
                    or any(len(a) != 4 or any(not math.isfinite(x) or abs(x) > 8 for x in a)
                           for a in (first, second))
                    or max(abs(a-b) for a, b in zip(first, second)) > 4):
                raise ValueError("Invalid measured chroma blend")
            # An 8x8 ordered grid of 8-pixel blocks distributes two measured
            # corrections when the browser skips the intermediate flat colour.
            rank = np.array([[0]], dtype=np.uint8)
            for _ in range(3):
                rank = np.block([[4*rank, 4*rank+2], [4*rank+3, 4*rank+1]])
            mask = rank[(np.arange(h)//8 % 8)[:, None], np.arange(w)//8 % 8] < parts
            def channel(axis):
                grey = np.where(mask, second[axis+2], first[axis+2])
                return grey + weight * (np.where(mask, second[axis], first[axis]) - grey)
            cb, cr = channel(0), channel(1)
    if has_correction:
        # A chroma shift at constant Y is a signed RGB vector. Apply only the
        # fraction that fits the source pixel's sRGB cube. Independent channel
        # clipping on decode would change its hue and would tint pure black bars.
        delta_r = cr * (2 * (1 - 0.2126) / 1023)
        delta_b = cb * (2 * (1 - 0.0722) / 1023)
        delta_g = -(0.2126 * delta_r + 0.0722 * delta_b) / 0.7152
        fraction = np.ones_like(y)
        for component, delta in ((r, delta_r), (g, delta_g), (b, delta_b)):
            magnitude = np.abs(delta)
            room = np.where(delta < 0, component, 1 - component)
            allowed = np.ones_like(y)
            np.divide(room, magnitude, out=allowed, where=magnitude > room)
            np.minimum(fraction, allowed, out=fraction)
        cb, cr = cb * fraction, cr * fraction
    with Path(path).open('xb') as f:
        f.write(f'YUV4MPEG2 W{w} H{h} F1:1 Ip A1:1 C444p10 XYSCSS=444P10 XCOLORRANGE=FULL\nFRAME\n'.encode('ascii'))
        for plane in (y*1023, (b-y)*(1023/(2*(1-0.0722)))+512+cb,
                      (r-y)*(1023/(2*(1-0.2126)))+512+cr):
            np.rint(plane).clip(0, 1023).astype('<u2').tofile(f)


if __name__ == '__main__':
    raise SystemExit("Use portfolio_avif.py for automatic encoding and colour correction.")
