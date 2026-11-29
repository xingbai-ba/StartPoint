' StartPoint launcher - requests admin rights (UAC) and starts Electron
' Uses a path relative to this script so the folder can live anywhere.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("Shell.Application")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
exe = dir & "\node_modules\electron\dist\electron.exe"
sh.ShellExecute exe, """" & dir & """ --no-sandbox", dir, "runas", 1
