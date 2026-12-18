Add-Type -AssemblyName System.Windows.Forms

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$form = New-Object Windows.Forms.Form
$dialog = New-Object System.Windows.Forms.OpenFileDialog
try {
    $form.TopMost = $true
    $form.Opacity = 0
    $form.ShowInTaskbar = $false
    $form.StartPosition = [Windows.Forms.FormStartPosition]::CenterScreen

    # Decode Russian strings from UTF-8 base64 to prevent codepage/BOM mojibake in powershell.exe
    $title = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("0JLRi9Cx0LXRgNC40YLQtSDQv9Cw0L/QutGDLdGF0YDQsNC90LjQu9C40YnQtSAo0YEg0L/QvtC00L/QsNC/0LrQsNC80Lgg0L/Qu9Cw0LPQuNC90L7QsiDQuNC70Lgg0L3QsNCy0YvQutC+0LIpINC4INC90LDQttC80LjRgtC1IMKr0J7RgtC60YDRi9GC0YzCuw=="))
    $fileName = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("0JLRi9Cx0L7RgCDRjdGC0L7QuSDQv9Cw0L/QutC4"))
    $filterName = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("0J/QsNC/0LrQuA=="))

    $dialog.Title = $title
    $dialog.ValidateNames = $false
    $dialog.CheckFileExists = $false
    $dialog.CheckPathExists = $true
    $dialog.FileName = $fileName
    $dialog.Filter = "$filterName|*.*"

    if ($env:APM_INITIAL_DIR -and (Test-Path -LiteralPath $env:APM_INITIAL_DIR)) {
        $dialog.InitialDirectory = $env:APM_INITIAL_DIR
    }

    $result = $dialog.ShowDialog($form)
    if ($result -eq [Windows.Forms.DialogResult]::OK) {
        $rawPath = $dialog.FileName
        if (Test-Path -LiteralPath $rawPath -PathType Container) {
            $selectedFolder = $rawPath
        } else {
            $selectedFolder = [System.IO.Path]::GetDirectoryName($rawPath)
        }
        if ($selectedFolder) {
            Write-Output $selectedFolder.Trim()
        }
    }
} finally {
    $dialog.Dispose()
    $form.Dispose()
}
