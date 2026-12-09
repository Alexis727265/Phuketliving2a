"""Build the optional, self-hosted Phuket surface. Run from the project root with
python tools/build-surface.py /path/to/ESA_WorldCover_10m_2021_v200_N06E096_Map.tif
Requires GDAL, Pillow, NumPy and SciPy. The normal site build uses the saved WebP.
Land cover adapted from ESA WorldCover 2021 v200 (CC BY 4.0), with relief from
the existing Mapzen terrain raster. Offshore color is illustrative, not bathymetry.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, zoom

w, h = 2048, 2752
rng = np.random.default_rng(74)
with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp) / 'classes.tif'
    subprocess.run(['gdalwarp', '-q', '-r', 'mode', '-te', '98.170', '7.720', '98.555', '8.235',
                    '-ts', str(w), str(h), sys.argv[1], str(path)], check=True)
    classes = np.array(Image.open(path))

def blur(field, sigma):
    return gaussian_filter(field.astype(np.float32), sigma)

def grain(period):
    samples = rng.standard_normal((h // period, w // period), dtype=np.float32)
    return zoom(samples, (h / samples.shape[0], w / samples.shape[1]), order=1)

def blend(a, b, weight):
    return a + (b - a) * weight.clip(0, 1)[..., None]

def rgb(r, g, b):
    return np.array([r, g, b], dtype=np.float32)

# Blend neighboring classes at the edge of a road, clearing or treeline.
land = (classes != 80) & (classes > 0)
town = classes == 50
palette = np.zeros((256, 3), dtype=np.float32)
palette[[10, 20, 30, 40, 50, 60, 80, 90, 95]] = [
    (55, 109, 62), (94, 137, 65), (134, 162, 79), (157, 170, 85),
    (192, 182, 159), (232, 211, 163), (52, 103, 71), (74, 130, 83), (39, 106, 78)]
base = palette[classes]
base = .51 * base + .32 * blur(base, (1.1, 1.1, 0)) + .17 * blur(base, (4, 4, 0))
terrain = np.array(Image.open('phuket-terrain.png'), dtype=np.float32)
meters = zoom((terrain[:, :, 0] * 256 + terrain[:, :, 1]) / 10, 4, order=3)
ridge = meters - blur(meters, 10)
detail = grain(1)
canopy = grain(3)
groves = grain(19)
base += rgb(1, .79, .4) * (detail * (10 + 19 * town) + canopy * 10
                           + groves * 10 + np.clip(ridge * .86, -36, 36))[..., None]
# Pale sandy fringes on low, exposed coasts. Preserve forested headlands.
inland = distance_transform_edt(land).astype(np.float32)
shore = np.exp(-.67 * (inland - 1)) * np.clip(1 - meters / 19, 0, 1)
base = blend(base, rgb(255, 232, 175), shore * (classes != 95) * .88)

# Different scales break up the offshore gradient. Soften the crop edges to
# blend with the continuous ocean plane used by both renderers.
distance = distance_transform_edt(~land).astype(np.float32)
shelf = distance * np.clip(1 + .17 * grain(86) + .10 * groves + .035 * canopy, .45, 1.6)
sea = blend(rgb(7, 61, 93), rgb(9, 120, 144), np.exp(-shelf / 87))
sea = blend(sea, rgb(16, 193, 178), np.exp(-shelf / 26))
sea = blend(sea, rgb(154, 236, 209), np.exp(-shelf / 6))
sea = blend(sea, rgb(245, 251, 227), np.exp(-1.1 * (distance - 1)) * (.50 + detail * .12))
surface = blend(sea, base, blur(land, .47))
y, x = np.ogrid[0:h, 0:w]
falloff = np.minimum(np.minimum(y, h-1-y) / h, np.minimum(x, w-1-x) / w)
t = np.clip(falloff / .061, 0, 1).astype(np.float32)
surface = blend(rgb(7, 61, 93), surface, t * t * (3 - 2 * t))
Image.fromarray(surface.clip(0, 255).astype(np.uint8)).save('phuket-surface.webp', quality=43, method=6)
