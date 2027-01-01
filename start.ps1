# Starts OsnaDrive on http://127.0.0.1:8765 and opens it in the browser.
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
python "$root\serve.py" 8765
