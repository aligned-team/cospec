// Windows environments as inputs to shell detection, shared by the unit rows and
// the comparison with the pinned binary. None was read off a Windows machine:
// the values are the ones Microsoft's about_PSModulePath describes.

// Windows sets the first for every process, cmd.exe included.
export const MACHINE_MODULES =
  'C:\\Program Files\\WindowsPowerShell\\Modules;' +
  'C:\\WINDOWS\\system32\\WindowsPowerShell\\v1.0\\Modules'

const PROGRAM_FILES = {
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  ProgramW6432: 'C:\\Program Files',
}

/** An environment whose `PSModulePath` is `folder` before the machine value. */
export function withFolder(folder: string) {
  return { ...PROGRAM_FILES, PSModulePath: `${folder};${MACHINE_MODULES}` }
}

const SQL_SERVER = 'Program Files\\Microsoft SQL Server\\150\\Tools\\PowerShell\\Modules\\'

export const NO_POWERSHELL_ON_WINDOWS = [
  ['the machine-wide value', { ...PROGRAM_FILES, PSModulePath: MACHINE_MODULES }],
  [
    'a SQL Server entry with a trailing backslash',
    withFolder('C:\\Program Files (x86)\\Microsoft SQL Server\\150\\Tools\\PowerShell\\Modules\\'),
  ],
  ['the same on D:', withFolder(`D:\\${SQL_SERVER}`)],
  [
    'a value stored unexpanded',
    {
      ...PROGRAM_FILES,
      PSModulePath:
        '%ProgramFiles%\\WindowsPowerShell\\Modules;' +
        '%SystemRoot%\\system32\\WindowsPowerShell\\v1.0\\Modules',
    },
  ],
  ['no ProgramFiles variable', { PSModulePath: MACHINE_MODULES }],
  [
    'a moved ProgramFiles',
    { ProgramFiles: 'E:\\Apps', PSModulePath: 'E:\\Apps\\WindowsPowerShell\\Modules' },
  ],
] as const

export const POWERSHELL_ON_WINDOWS = [
  ['Windows PowerShell 5.1', withFolder('C:\\Users\\dev\\Documents\\WindowsPowerShell\\Modules')],
  [
    'PowerShell 7',
    withFolder(
      'C:\\Users\\dev\\Documents\\PowerShell\\Modules;' +
        'C:\\Program Files\\PowerShell\\Modules;c:\\program files\\powershell\\7\\Modules',
    ),
  ],
  [
    'Documents under OneDrive',
    withFolder('C:\\Users\\dev\\OneDrive - Contoso\\Documents\\PowerShell\\Modules'),
  ],
  ['Documents on a network share', withFolder('\\\\files\\home$\\dev\\WindowsPowerShell\\Modules')],
  ['Documents on another drive', withFolder('D:\\PowerShell\\Modules')],
  [
    'the LocalSystem account',
    withFolder(
      'C:\\WINDOWS\\system32\\config\\systemprofile\\Documents\\WindowsPowerShell\\Modules',
    ),
  ],
  ['forward slashes', withFolder('C:/Users/dev/Documents/PowerShell/Modules/')],
] as const

export const CMD_EXE = {
  ...PROGRAM_FILES,
  ComSpec: 'C:\\WINDOWS\\system32\\cmd.exe',
  PSModulePath: MACHINE_MODULES,
}

/** cmd.exe started from a PowerShell session, which hands its value down. */
export const CMD_EXE_FROM_POWERSHELL = {
  ...CMD_EXE,
  PROMPT: '$P$G',
  PSModulePath: `C:\\Users\\dev\\Documents\\WindowsPowerShell\\Modules;${MACHINE_MODULES}`,
}
