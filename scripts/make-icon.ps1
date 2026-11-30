Add-Type -AssemblyName System.Drawing

$size = 512
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear([System.Drawing.Color]::Transparent)

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

$pad = 26.0
$side = $size - 2 * $pad
$rect = New-Object System.Drawing.RectangleF($pad, $pad, $side, $side)
$path = New-RoundedPath $rect.X $rect.Y $rect.Width $rect.Height 112

$c1 = [System.Drawing.Color]::FromArgb(255, 179, 155, 255)
$c2 = [System.Drawing.Color]::FromArgb(255, 124, 92, 255)
$c3 = [System.Drawing.Color]::FromArgb(255, 34, 211, 238)
$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c3, 45.0)
$blend = New-Object System.Drawing.Drawing2D.ColorBlend(3)
$blend.Colors = @($c1, $c2, $c3)
$blend.Positions = @(0.0, 0.5, 1.0)
$brush.InterpolationColors = $blend
$g.FillPath($brush, $path)

$font = New-Object System.Drawing.Font("Segoe UI", 250, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$fmt = New-Object System.Drawing.StringFormat
$fmt.Alignment = [System.Drawing.StringAlignment]::Center
$fmt.LineAlignment = [System.Drawing.StringAlignment]::Center

$shadowBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(60, 20, 8, 60))
$shadowRect = New-Object System.Drawing.RectangleF(0, 14, $size, $size)
$g.DrawString("E", $font, $shadowBrush, $shadowRect, $fmt)

$textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 12, 8, 24))
$textRect = New-Object System.Drawing.RectangleF(0, 0, $size, $size)
$g.DrawString("E", $font, $textBrush, $textRect, $fmt)

$outDir = Join-Path (Split-Path $PSScriptRoot -Parent) "build"
New-Item -ItemType Directory -Force $outDir | Out-Null
$out = Join-Path $outDir "icon.png"
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)

# Conferência rápida: cantos transparentes, centro opaco, letra escura.
$corner = $bmp.GetPixel(4, 4)
$center = $bmp.GetPixel(256, 400)
$letter = $bmp.GetPixel(256, 256)
Write-Output ("canto_a={0} centro=({1},{2},{3}) letra=({4},{5},{6})" -f $corner.A, $center.R, $center.G, $center.B, $letter.R, $letter.G, $letter.B)

$g.Dispose()
$bmp.Dispose()
Write-Output "icon gerado: $out"
