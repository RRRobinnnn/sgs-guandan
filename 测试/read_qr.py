"""Read the browser-rendered synthetic invite with a separate optical decoder."""
from pathlib import Path
import glob
import sys
try:
    import cv2
except ImportError:
    cached = glob.glob(str(Path.home()/".cache/uv/archive-v0/*/cv2/cv2*.so"))
    sys.path.insert(0, str(Path(cached[0]).parents[1]))
    import cv2

reader=cv2.QRCodeDetector()
img=cv2.imread(sys.argv[1])
text, corners, _=reader.detectAndDecode(img)
assert corners is not None and text==sys.argv[2], "Invite failed optical QR roundtrip"
print('Independent decode of rendered synthetic QR PASS')
