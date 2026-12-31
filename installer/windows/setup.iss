; Inno Setup script for the Windows installer.
; Built by .github/workflows/main.yml with: ISCC /DMyAppVersion=... /DSourceDir=... /DOutputDir=... /DIconFile=...

#ifndef MyAppVersion
  #define MyAppVersion "0.0.0"
#endif
#ifndef SourceDir
  #error SourceDir must be passed on the ISCC command line
#endif
#ifndef OutputDir
  #define OutputDir "."
#endif
#ifndef IconFile
  #define IconFile ""
#endif

[Setup]
AppId={{6E1C3B7A-4F2D-4B8E-9C1A-5D7F0E2B9A41}
AppName=SoundCloudDownloader
AppVersion={#MyAppVersion}
AppPublisher=KeeblerNubs
AppPublisherURL=https://github.com/KeeblerNubs/SoundCloudDownloader
DefaultDirName={autopf}\SoundCloudDownloader
DefaultGroupName=SoundCloudDownloader
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename=SoundCloudDownloader-{#MyAppVersion}-Setup-x64
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
UninstallDisplayIcon={app}\SoundCloudDownloader.exe
#if IconFile != ""
SetupIconFile={#IconFile}
#endif

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\SoundCloudDownloader"; Filename: "{app}\SoundCloudDownloader.exe"
Name: "{autodesktop}\SoundCloudDownloader"; Filename: "{app}\SoundCloudDownloader.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\SoundCloudDownloader.exe"; Description: "Launch SoundCloudDownloader"; Flags: nowait postinstall skipifsilent
