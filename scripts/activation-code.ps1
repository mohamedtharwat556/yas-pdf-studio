# The desktop shortcut "طلّع كود تفعيل": asks for the device number a customer sent on WhatsApp, makes the
# activation code with scripts/license-keygen.mjs, copies it to the clipboard and shows it. Nothing to type
# in a terminal.
Add-Type -AssemblyName Microsoft.VisualBasic
Add-Type -AssemblyName System.Windows.Forms
$root = Split-Path -Parent $PSScriptRoot
$title = 'YAS PDF Studio'

while ($true) {
  $id = [Microsoft.VisualBasic.Interaction]::InputBox("الصق رقم جهاز العميل هنا`n(زي: RWGP-LZKD-HNOX-QKMB)", $title, '')
  if ([string]::IsNullOrWhiteSpace($id)) { exit }
  # The customer may paste the whole WhatsApp message: keep only the device number out of it.
  $match = [regex]::Match($id.ToUpper(), '[A-Z2-7]{4}-?[A-Z2-7]{4}-?[A-Z2-7]{4}-?[A-Z2-7]{4}')
  if (-not $match.Success) {
    [System.Windows.Forms.MessageBox]::Show('ده مش رقم جهاز. الرقم شكله كده: RWGP-LZKD-HNOX-QKMB', $title, 'OK', 'Warning') | Out-Null
    continue
  }
  $out = & node "$root\scripts\license-keygen.mjs" $match.Value 2>&1 | Out-String
  $code = [regex]::Match($out, 'YAS-[A-Za-z0-9_\-]+').Value
  if (-not $code) {
    [System.Windows.Forms.MessageBox]::Show("حصلت مشكلة ومطلعش كود:`n$out", $title, 'OK', 'Error') | Out-Null
    exit 1
  }
  Set-Clipboard -Value $code
  # Every code issued goes into a sheet Excel opens (UTF-8 with a BOM so Arabic names read right): who, which
  # device, which code and when. It stays on this laptop, beside the keys, and out of git.
  $customer = [Microsoft.VisualBasic.Interaction]::InputBox("اسم العميل أو المدرسة (اختياري، للسجل بس)", $title, '')
  $log = Join-Path $root 'activation-log.csv'
  if (-not (Test-Path $log)) { [IO.File]::WriteAllText($log, "التاريخ,العميل,رقم الجهاز,الكود`r`n", (New-Object Text.UTF8Encoding $true)) }
  $clean = ($customer -replace '[,"\r\n]', ' ').Trim()
  $line = "{0},{1},{2},{3}`r`n" -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $clean, $match.Value, $code
  [IO.File]::AppendAllText($log, $line, (New-Object Text.UTF8Encoding $false))
  $again = [System.Windows.Forms.MessageBox]::Show("الكود اتنسخ ✓ واتسجل في activation-log.csv`nروح الواتس واعمل لصق وابعته للعميل.`n`n$code`n`nعايز تطلّع كود لعميل تاني؟", $title, 'YesNo', 'Information')
  if ($again -ne 'Yes') { exit }
}
