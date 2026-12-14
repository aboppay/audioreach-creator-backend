# QWSP <=> AWSP converter
- This file describes converting QWSP <=> AWSP
- Description referres to the C# implementation in files  AwspWorkspaceFileHeader.cs & AwspWorkspaceFilePacker.cs, placed in same directory of this file.
- AWSP is just compressed version of set of JSON files.
- QWSP is compressed and encoded version of JSON files.

## QWSP -> AWSP
- Input QWSP file path to method DecryptFile()
- This will decrypt the file and unpack JSON files, which are part of AWSP
## AWSP -> QWSP
- Unpack a .awsp file using unpack() method
- Then call pack() to compress and encrypt.