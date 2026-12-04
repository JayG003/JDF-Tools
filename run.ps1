# Launch the PDF Compressor desktop app
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location $here

# Locate node (nvm4w installs it on PATH at runtime)
& node node_modules/electron/cli.js .

Pop-Location
