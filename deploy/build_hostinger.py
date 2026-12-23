"""Builds dist/lab.zip: the folder to upload to public_html/lab on Hostinger."""
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "hostinger_lab"
OUT = ROOT / "dist" / "lab"

shutil.rmtree(ROOT / "dist", ignore_errors=True)
shutil.copytree(SRC, OUT, ignore=shutil.ignore_patterns("data", "__pycache__"))
shutil.copytree(ROOT / "static", OUT / "static", ignore=shutil.ignore_patterns("login.html", "__pycache__"))
(OUT / "data").mkdir()

archive = ROOT / "dist" / "lab.zip"
with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
    for f in OUT.rglob("*"):
        z.write(f, f.relative_to(OUT).as_posix())
print("Built", archive)
