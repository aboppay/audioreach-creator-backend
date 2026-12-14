using Newtonsoft.Json;
using System.Collections.Generic;

namespace qcom.mm.avt.qact.QSM.WorkspaceFileManager.AwspWorkspaceFilePackerNs
{
   internal enum AwspWorkspaceContentType
   {
      JSON,
      XML
   }

   internal class AwspWorkspaceFileVersion
   {
      [JsonProperty("major")]
      public uint Major { get; set; }

      [JsonProperty("minor")]
      public uint Minor { get; set; }
   }

   internal class AwspWorkspaceFileInfo
   {
      [JsonProperty("type")]
      [JsonConverter(typeof(Newtonsoft.Json.Converters.StringEnumConverter))]
      public AwspWorkspaceContentType Type { get; set; }

      [JsonProperty("isZipped")]
      public bool IsZipped { get; set; }

      [JsonProperty("isEncrypted")]
      public bool IsEncrypted { get; set; }
   }

   internal class AwspWorkspaceFileHeader
   {
      [JsonProperty("version")]
      public AwspWorkspaceFileVersion Version { get; set; }

      [JsonProperty("acdbFilePath")]
      public string AcdbFilePath { get; set; }

      [JsonProperty("acdbPairKey")]
      public string AcdbPairKey { get; set; }

      [JsonProperty("eacFilePath")]
      public string EacFilePath { get; set; }

      [JsonProperty("workspaceFileInfo")]
      public AwspWorkspaceFileInfo FileInfo { get; set; }
   }

   internal class AwspWorkspacePackerOptions
   {
      public AwspWorkspaceFileVersion            Version      { get; set; } = new AwspWorkspaceFileVersion { Major = 1, Minor = 0 };
      public string                          AcdbFilePath { get; set; }
      public string                          AcdbPairKey  { get; set; }
      public string                          EacFilePath  { get; set; }
      public AwspWorkspaceContentType            Type         { get; set; } = AwspWorkspaceContentType.JSON;
      public bool                            IsZipped     { get; set; } = true;
      public bool                            IsEncrypted  { get; set; } = true;
      public Dictionary<string, string>      FileContents { get; set; } = new Dictionary<string, string>();
   }

   internal class AwspWorkspaceUnpackResult
   {
      public AwspWorkspaceFileHeader             Header  { get; set; }
      public Dictionary<string, string>      FileContents   { get; set; }
   }
}
