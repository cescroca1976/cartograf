# Cartògraf - servidor web local mínim (sense instal·lar res). Obre http://localhost:8777 (o el següent port lliure)/
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$listener = $null
# Busca un port lliure (el 8765 el poden fer servir altres programes)
foreach ($p in 8777..8799) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  try { $l.Start(); $listener = $l; $port = $p; break } catch { $l.Close() }
}
if (-not $listener) { Write-Host "No he trobat cap port lliure entre 8777 i 8799."; Read-Host "Prem Retorn per sortir"; exit }
$types = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.mjs'='text/javascript; charset=utf-8'; '.css'='text/css; charset=utf-8';
  '.json'='application/json; charset=utf-8'; '.woff2'='font/woff2'; '.png'='image/png'; '.svg'='image/svg+xml'; '.ico'='image/x-icon' }
Write-Host "Cartograf funcionant a http://localhost:$port/  (tanca aquesta finestra per aturar-lo)"
Start-Process "http://localhost:$port/"
while ($listener.IsListening) {
  try { $ctx = $listener.GetContext() } catch { continue }
  # Cada petició va dins un try: si el navegador cancel·la una descàrrega, el servidor no s'ha d'aturar
  try {
    $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
    if ($path -eq '/') { $path = '/index.html' }
    $file = Join-Path $root ($path.TrimStart('/').Replace('/', '\'))
    $full = [IO.Path]::GetFullPath($file)
    if ($full.StartsWith($root) -and (Test-Path -LiteralPath $full -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($full)
      $ext = [IO.Path]::GetExtension($full).ToLower()
      $ctx.Response.ContentType = $(if ($types[$ext]) { $types[$ext] } else { 'application/octet-stream' })
      $ctx.Response.Headers.Add('Cache-Control', 'no-cache')
      $ctx.Response.ContentLength64 = $bytes.Length
      $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else { $ctx.Response.StatusCode = 404 }
  } catch { Write-Host ("Avis: " + $_.Exception.Message) }
  try { $ctx.Response.Close() } catch { }
}
