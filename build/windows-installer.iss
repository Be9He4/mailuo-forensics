; Generated beside the validated portable directory. Compile with ISCC (Inno Setup 6).
[Setup]
AppId=MailuoForensics-@PROFILE@
AppName=脉络智证 (@PROFILE@)
AppVersion=@VERSION@
DefaultDirName={localappdata}\Programs\MailuoForensics\@PROFILE@\@VERSION@
DefaultGroupName=脉络智证 (@PROFILE@)
UsePreviousAppDir=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=.
OutputBaseFilename=Mailuo-@PROFILE@-@VERSION@-setup
Compression=lzma2
SolidCompression=yes
UninstallDisplayIcon={app}\Mailuo.exe
LicenseFile=@PROFILE@\LICENSE

[Files]
@FILES@

[Icons]
Name: "{group}\脉络智证"; Filename: "{app}\Mailuo.exe"
