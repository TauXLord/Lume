"""Package the contributor's Mac artwork for Capacitor after native sync."""
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[1]
icon = Image.open(root / "desktop/icons/icon.png").convert("RGBA")
res = root / "mobile/android/app/src/main/res"
for density, size in zip(("mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"), (48, 72, 96, 144, 192)):
    folder = res / ("mipmap-" + density)
    folder.mkdir(parents=True, exist_ok=True)
    tile = icon.resize((size, size), Image.Resampling.LANCZOS)
    for name in ("ic_launcher", "ic_launcher_round"):
        tile.save(folder / (name + ".png"))
    # Adaptive icons have a 108 dp canvas and a 66 dp safe area.
    canvas = Image.new("RGBA", (size * 108 // 48,) * 2)
    art = icon.resize((size * 66 // 48,) * 2, Image.Resampling.LANCZOS)
    canvas.alpha_composite(art, ((canvas.width - art.width) // 2,) * 2)
    canvas.save(folder / "ic_launcher_foreground.png")

assets = root / "mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset"
file, = list(assets.glob("*.png"))
# iOS requires an opaque RGB package.
tile = Image.new("RGB", (1024, 1024), "#10233c")
tile.paste(icon.resize(tile.size, Image.Resampling.LANCZOS), (0, 0), icon.getchannel("A").resize(tile.size, Image.Resampling.LANCZOS))
tile.save(file)
