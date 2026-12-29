' Generic hidden launcher: runs the given command line with NO visible window.
' Usage: wscript //B //Nologo run-hidden.vbs "<target.cmd>" [args...]
' WshShell.Run(cmd, 0, False): window style 0 = hidden, do not wait.
Option Explicit
Dim args, i, line
Set args = WScript.Arguments
If args.Count = 0 Then WScript.Quit 1
line = ""
For i = 0 To args.Count - 1
  If i > 0 Then line = line & " "
  line = line & """" & args(i) & """"
Next
' Wrap in extra quotes so cmd /c does not strip the target's own quotes.
CreateObject("WScript.Shell").Run "cmd /c """ & line & """", 0, False
