' StartPoint launcher - requests admin rights (UAC) and starts Electron
Set sh = CreateObject("Shell.Application")
sh.ShellExecute "E:\StartPoint\node_modules\electron\dist\electron.exe", """E:\StartPoint"" --no-sandbox", "E:\StartPoint", "runas", 1
