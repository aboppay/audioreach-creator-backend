using com.qcom.mm.avt.Common.DefinitionsLib.Utility;
using Newtonsoft.Json;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using Utilities = qcom.mm.avt.UtilityLib.Utilities;
namespace qcom.mm.avt.qact.QSM.WorkspaceFileManager.AwspWorkspaceFilePackerNs
{
   internal class AwspWorkspaceFilePacker
   {
      private static readonly byte[] Magic = Encoding.ASCII.GetBytes("AWSP");
      private const string WspPassword = "Qact235!";

      // ===== Pack =====

      internal void Pack(string outputPath, AwspWorkspacePackerOptions options)
      {
         string zipPath = TempFileManager.GetTempFileName("zip");
         try
         {
            Utilities.ZipFiles(options.FileContents, zipPath);
            byte[] rawData = File.ReadAllBytes(zipPath);

            if (options.IsEncrypted)
               rawData = EncryptBytes(rawData);

            var header = new AwspWorkspaceFileHeader
            {
               Version      = options.Version ?? new AwspWorkspaceFileVersion { Major = 1, Minor = 0 },
               AcdbFilePath = options.AcdbFilePath ?? string.Empty,
               AcdbPairKey  = options.AcdbPairKey,
               EacFilePath  = options.EacFilePath  ?? string.Empty,
               FileInfo     = new AwspWorkspaceFileInfo
               {
                  Type        = options.Type,
                  IsZipped    = true,
                  IsEncrypted = options.IsEncrypted
               }
            };

            byte[] headerBytes = Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(header));

            using (var fs = new FileStream(outputPath, FileMode.Create))
            using (var writer = new BinaryWriter(fs))
            {
               writer.Write(Magic);
               writer.Write((uint)headerBytes.Length);
               writer.Write(headerBytes);
               writer.Write((uint)rawData.Length);
               writer.Write(rawData);
            }
         }
         finally
         {
            if (File.Exists(zipPath)) File.Delete(zipPath);
         }
      }

      // ===== Unpack =====

      internal AwspWorkspaceUnpackResult Unpack(string inputPath)
      {
         AwspWorkspaceFileHeader header;
         byte[] rawData;

         using (var fs = new FileStream(inputPath, FileMode.Open, FileAccess.Read))
         using (var reader = new BinaryReader(fs))
         {
            byte[] magic = reader.ReadBytes(4);
            if (!magic.SequenceEqual(Magic))
               throw new InvalidDataException("Not a valid workspace file — magic bytes mismatch.");

            uint headerLen = reader.ReadUInt32();
            byte[] headerBytes = reader.ReadBytes((int)headerLen);
            header = JsonConvert.DeserializeObject<AwspWorkspaceFileHeader>(
                        Encoding.UTF8.GetString(headerBytes));

            uint rawDataLen = reader.ReadUInt32();
            rawData = reader.ReadBytes((int)rawDataLen);
         }

         if (header.FileInfo.IsEncrypted)
            rawData = DecryptBytes(rawData);

         string zipPath = TempFileManager.GetTempFileName("zip");
         try
         {
            File.WriteAllBytes(zipPath, rawData);
            Dictionary<string, string> files = Utilities.UnzipFiles(zipPath);
            return new AwspWorkspaceUnpackResult { Header = header, FileContents = files };
         }
         finally
         {
            if (File.Exists(zipPath)) File.Delete(zipPath);
         }
      }

      // ===== Decrypt =====

      internal string DecryptFile(string inputPath)
      {
         AwspWorkspaceFileHeader header;
         byte[] rawData;

         using (var fs = new FileStream(inputPath, FileMode.Open, FileAccess.Read))
         using (var reader = new BinaryReader(fs))
         {
            byte[] magic = reader.ReadBytes(4);
            if (!magic.SequenceEqual(Magic))
               throw new InvalidDataException("Not a valid workspace file — magic bytes mismatch.");

            uint headerLen = reader.ReadUInt32();
            byte[] headerBytes = reader.ReadBytes((int)headerLen);
            header = JsonConvert.DeserializeObject<AwspWorkspaceFileHeader>(
                        Encoding.UTF8.GetString(headerBytes));

            uint rawDataLen = reader.ReadUInt32();
            rawData = reader.ReadBytes((int)rawDataLen);
         }

         if (header.FileInfo.IsEncrypted)
            rawData = DecryptBytes(rawData);

         header.FileInfo.IsEncrypted = false;

         string outputPath = Path.Combine(
            Path.GetDirectoryName(inputPath),
            Path.GetFileNameWithoutExtension(inputPath) + "_Decrypted" + Path.GetExtension(inputPath));

         byte[] newHeaderBytes = Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(header));

         using (var fs = new FileStream(outputPath, FileMode.Create))
         using (var writer = new BinaryWriter(fs))
         {
            writer.Write(Magic);
            writer.Write((uint)newHeaderBytes.Length);
            writer.Write(newHeaderBytes);
            writer.Write((uint)rawData.Length);
            writer.Write(rawData);
         }

         return outputPath;
      }

      // ===== Helpers =====

      private byte[] EncryptBytes(byte[] data)
      {
         string tempPlain     = TempFileManager.GetTempFileName();
         string tempEncrypted = TempFileManager.GetTempFileName();
         try
         {
            File.WriteAllBytes(tempPlain, data);
            if (!Utilities.EncryptFile(tempPlain, tempEncrypted, WspPassword))
               throw new InvalidOperationException("Encryption failed.");
            return File.ReadAllBytes(tempEncrypted);
         }
         finally
         {
            if (File.Exists(tempPlain))     File.Delete(tempPlain);
            if (File.Exists(tempEncrypted)) File.Delete(tempEncrypted);
         }
      }

      private byte[] DecryptBytes(byte[] data)
      {
         string tempEncrypted = TempFileManager.GetTempFileName();
         string tempPlain     = TempFileManager.GetTempFileName();
         try
         {
            File.WriteAllBytes(tempEncrypted, data);
            if (!Utilities.DecryptFile(tempEncrypted, tempPlain, WspPassword))
               throw new InvalidOperationException("Decryption failed.");
            return File.ReadAllBytes(tempPlain);
         }
         finally
         {
            if (File.Exists(tempEncrypted)) File.Delete(tempEncrypted);
            if (File.Exists(tempPlain))     File.Delete(tempPlain);
         }
      }
   }
}
