# Gera os ícones do Epaminondas a partir de uma imagem quadrada.
# Uso: powershell -File scripts/make-icon.ps1 -Source "C:\caminho\imagem.png"

param(
  [Parameter(Mandatory = $true)][string]$Source,
  # Raio dos cantos em % do lado (0 desliga o arredondamento).
  [double]$RadiusPercent = 18
)

Add-Type -AssemblyName System.Drawing

$root = Split-Path $PSScriptRoot -Parent
$outDir = Join-Path $root "build"
New-Item -ItemType Directory -Force $outDir | Out-Null

$src = [System.Drawing.Image]::FromFile((Resolve-Path $Source).Path)

function Resize-Square([System.Drawing.Image]$image, [int]$size, [bool]$rounded) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $bmp.SetResolution(96, 96)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

  if ($rounded -and $RadiusPercent -gt 0) {
    $r = [float]($size * $RadiusPercent / 100.0)
    $d = [float]($r * 2)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc(0, 0, $d, $d, 180, 90)
    $path.AddArc(($size - $d), 0, $d, $d, 270, 90)
    $path.AddArc(($size - $d), ($size - $d), $d, $d, 0, 90)
    $path.AddArc(0, ($size - $d), $d, $d, 90, 90)
    $path.CloseFigure()
    $g.SetClip($path)
  }

  # Cobre a tela inteira preservando o quadrado de origem (letterbox centrado).
  $side = [Math]::Min($image.Width, $image.Height)
  $sx = ($image.Width - $side) / 2
  $sy = ($image.Height - $side) / 2
  $srcRect = New-Object System.Drawing.RectangleF($sx, $sy, $side, $side)
  $dstRect = New-Object System.Drawing.RectangleF(0, 0, $size, $size)
  $g.DrawImage($image, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  return $bmp
}

# PNG principal (Linux/macOS, janela em desenvolvimento, README).
$png = Resize-Square $src 512 $true
$pngPath = Join-Path $outDir "icon.png"
$png.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$png.Dispose()

# ICO multi-resolução (Windows: exe, atalho, barra de tarefas, busca).
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$frames = @()
foreach ($s in $sizes) {
  $bmp = Resize-Square $src $s $true
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $frames += , @{ Size = $s; Bytes = $ms.ToArray() }
  $ms.Dispose()
  $bmp.Dispose()
}

$icoPath = Join-Path $outDir "icon.ico"
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)                # reservado
$bw.Write([UInt16]1)                # tipo: ícone
$bw.Write([UInt16]$frames.Count)    # quantidade de imagens

$offset = 6 + (16 * $frames.Count)
foreach ($f in $frames) {
  $dim = if ($f.Size -ge 256) { 0 } else { $f.Size }
  $bw.Write([Byte]$dim)              # largura
  $bw.Write([Byte]$dim)              # altura
  $bw.Write([Byte]0)                 # cores da paleta
  $bw.Write([Byte]0)                 # reservado
  $bw.Write([UInt16]1)               # planos
  $bw.Write([UInt16]32)              # bits por pixel
  $bw.Write([UInt32]$f.Bytes.Length) # tamanho do quadro
  $bw.Write([UInt32]$offset)         # deslocamento do quadro
  $offset += $f.Bytes.Length
}

foreach ($f in $frames) { $bw.Write($f.Bytes) }
$bw.Flush()
$fs.Close()

$src.Dispose()

Write-Output ("ico=" + $icoPath + " bytes=" + (Get-Item $icoPath).Length + " quadros=" + $sizes.Count)
Write-Output ("png=" + $pngPath + " bytes=" + (Get-Item $pngPath).Length)
