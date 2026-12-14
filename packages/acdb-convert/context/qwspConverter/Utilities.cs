using qcom.mm.avt.Diagnostics.Logging;
using System;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace qcom.mm.avt.UtilityLib
{
   public class Utilities
   {
      [DllImport("msvcrt.dll", CallingConvention = CallingConvention.Cdecl)]
      private static extern int memcmp(byte[] b1, byte[] b2, long count);

      public static bool ByteArrayCompare(byte[] b1, byte[] b2)
      {
         // Validate buffers are the same length.
         // This also ensures that the count does not exceed the length of either buffer.
         return b1.Length == b2.Length && memcmp(b1, b2, b1.Length) == 0;
      }

      public static string GetEnumDescription(Enum value)
      {
         // Get the Description attribute value for the enum value
         FieldInfo fi = value.GetType().GetField(value.ToString());
         DescriptionAttribute[] attributes = (DescriptionAttribute[])fi.GetCustomAttributes(typeof(DescriptionAttribute), false);

         if (attributes.Length > 0)
            return attributes[0].Description;
         else
            return value.ToString();
      }

      public static string Zip(string orininalString)
      {
         byte[] byteArray = Encoding.Default.GetBytes(orininalString);

         //Prepare for compress
         System.IO.MemoryStream stream = new System.IO.MemoryStream();
         System.IO.Compression.GZipStream gzip = new System.IO.Compression.GZipStream(stream,
             System.IO.Compression.CompressionMode.Compress, true);

         //Compress
         gzip.Write(byteArray, 0, byteArray.Length);
         gzip.Close();

         stream.Position = 0;
         byte[] compressedData = new byte[stream.Length];
         stream.Read(compressedData, 0, compressedData.Length);
         stream.Close();

         byte[] gzip_compressed_data = new byte[compressedData.Length + 4];
         Buffer.BlockCopy(BitConverter.GetBytes(byteArray.Length), 0, gzip_compressed_data, 0, 4);
         Buffer.BlockCopy(compressedData, 0, gzip_compressed_data, 4, compressedData.Length);
         return Convert.ToBase64String(gzip_compressed_data);
      }

      public static string Unzip(string CompressedString)
      {
         byte[] byteArray = Convert.FromBase64String(CompressedString);
         int dataLength = BitConverter.ToInt32(byteArray, 0);

         //Prepare for decompress
         System.IO.MemoryStream stream = new System.IO.MemoryStream();
         stream.Write(byteArray, 4, byteArray.Length - 4);

         byteArray = new byte[dataLength];
         stream.Position = 0;

         System.IO.Compression.GZipStream gzip = new System.IO.Compression.GZipStream(stream,
             System.IO.Compression.CompressionMode.Decompress);

         //Decompress
         int rByte = gzip.Read(byteArray, 0, dataLength);
         gzip.Close();
         stream.Close();
         return Encoding.Default.GetString(byteArray);
      }

      /// <summary>
      /// All QC IDs should be less than 0x10000000. Customers' ID should be larger than that.
      /// </summary>
      /// <param name="id"></param>
      /// <returns></returns>
      public static bool IsQualcommID(uint id)
      {
         if (id <= 0x10000000 ||
             id == 0xFFFFFFFF)//See DatabaseView.xaml.cs GetPayloadForASelectedVolumeModule()
            return true;
         else
            return false;
      }

      public static bool IsQualcommID(string idStr)
      {
         uint id = ConverterUtility.ConverterUtils.ConvertStringToUInt32(idStr);
         if (id <= 0x10000000 ||
             id == 0xFFFFFFFF)//See DatabaseView.xaml.cs GetPayloadForASelectedVolumeModule()
            return true;
         else
            return false;
      }

      /// <summary>
      /// Parse a formula string for dynamic array length
      /// </summary>
      /// <param name="formulaStr">a formular string with integers only.
      /// Support +, -, *, /, (, ). No other complicated operators supported.</param>
      /// <returns></returns>
      private static string ParseFormulaString_Int(string formulaStr)
      {
         formulaStr = Regex.Replace(formulaStr, @"\s+", "");//remove white spaces

         int indexFirstStart = formulaStr.IndexOf(@"(");//index of first start bracket "("
         int indexFirstEnd = formulaStr.IndexOf(@")"); //index of first end bracket ")"

         int result = 0;
         if (indexFirstStart == -1) //no "("
         {
            if (indexFirstEnd == -1) //no ")", directly calculate result
            {
               result = Calculator_Int(formulaStr);
               return result.ToString();
            }
            else //there is ")", extract expression before it then calculate
            {
               string strBefore = formulaStr.Substring(0, indexFirstEnd);//get string before the first ")"
               result = Calculator_Int(strBefore);
               string restStr = formulaStr.Substring(indexFirstEnd + 1);//get rest of string
               string newFormulaStr = result.ToString() + restStr;
               result = Calculator_Int(ParseFormulaString_Int(newFormulaStr));
               return result.ToString();
            }
         }
         else//there is "(", parse it further
         {
            if (indexFirstStart < indexFirstEnd)
            {
               string strBefore = formulaStr.Substring(0, indexFirstStart);//get string before the first "("
               string restStr = formulaStr.Substring(indexFirstStart + 1);//get rest of string
               string parsedRestStr = ParseFormulaString_Int(restStr);
               return strBefore + parsedRestStr;
            }
            else
            {
               string strBefore = formulaStr.Substring(0, indexFirstEnd);//get string before the first ")"
               result = Calculator_Int(strBefore);
               string restStr = formulaStr.Substring(indexFirstEnd + 1);//get rest of string
               string newFormulaStr = result.ToString() + restStr;
               return ParseFormulaString_Int(newFormulaStr);
            }
         }
      }

      private static int Calculator_Int(string formulaStr)
      {
         int result = 0;
         if (formulaStr.Contains("+"))
         {
            string[] segments = formulaStr.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments != null)
            {
               foreach (string segment in segments)
               {
                  if (segment.Contains("-") || segment.Contains("*") || segment.Contains("/"))
                  {
                     result += Calculator_Int(segment);
                  }
                  else
                  {
                     result += int.Parse(RemoveDelimiters(segment));
                  }
               }
            }
         }
         else if (formulaStr.Contains("-"))
         {
            string[] segments = formulaStr.Split(new char[] { '-' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments != null)
            {
               if (segments[0].Contains("*") || segments[0].Contains("/"))
                  result = Calculator_Int(segments[0]);
               else
                  result = int.Parse(segments[0]);
               for (int i = 1; i < segments.Length; i++)
               {
                  if (segments[i].Contains("*") || segments[i].Contains("/"))
                  {
                     result -= Calculator_Int(segments[i]);
                  }
                  else
                  {
                     result -= int.Parse(RemoveDelimiters(segments[i]));
                  }
               }
            }
         }
         else if (formulaStr.Contains("*"))
         {
            result = 1;
            string[] segments = formulaStr.Split(new char[] { '*' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments != null)
            {
               foreach (string segment in segments)
               {
                  if (segment.Contains("/"))
                  {
                     result *= Calculator_Int(segment);
                  }
                  else
                  {
                     result *= int.Parse(RemoveDelimiters(segment));
                  }
               }
            }
         }
         else if (formulaStr.Contains("/"))
         {
            string[] segments = formulaStr.Split(new char[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments != null)
            {
               result = int.Parse(segments[0]);
               for (int i = 1; i < segments.Length; i++)
               {
                  result /= int.Parse(RemoveDelimiters(segments[i]));
               }
            }
         }
         else
            result = int.Parse(RemoveDelimiters(formulaStr));

         return result;
      }

      public static bool ParseArrayLenFormulaStr(string formulaStr, out int len)
      {
         try
         {
            string simplifiedStr = ParseFormulaString_Int(formulaStr);
            len = Calculator_Int(simplifiedStr);
            return true;
         }
         catch (Exception)
         {
            len = 0;
            return false;
         }
      }

      public static bool CalculateDataForFormula(string formulaStr, out double value)
      {
         try
         {
            string simplifiedStr = ParseFormulaString(formulaStr);
            value = Calculator_Double(simplifiedStr);
            return true;
         }
         catch (Exception)
         {
            value = 0;
            return false;
         }
      }

      private static string ParseFormulaString(string formulaStr)
      {
         formulaStr = Regex.Replace(formulaStr, @"\s+", "");//remove white spaces
         formulaStr = formulaStr.ToLower();

         int indexOfLog = formulaStr.IndexOf(@"log");
         if (indexOfLog != -1)
         {
            string beforeStr = formulaStr.Substring(0, indexOfLog);
            string afterStr = formulaStr.Substring(indexOfLog + 3);

            int indexStart = afterStr.IndexOf(@"(");//index of first start bracket "("
            int indexEnd = FindEndBracketIndex(afterStr, indexStart + 1); //index of paired end bracket ")"
            string afterLogStr = afterStr.Substring(indexEnd + 1);
            string baseNumStr = "10";
            if (indexStart != 0)
               baseNumStr = afterStr.Substring(0, indexStart);

            string v = afterStr.Substring(indexStart + 1, indexEnd - indexStart - 1);
            v = ParseFormulaString(v);
            double dv = Calculator_Double(v);
            double baseNum = 0.0;
            if (baseNumStr == "e")
               baseNum = Math.E;
            else
               baseNum = double.Parse(baseNumStr);
            formulaStr = beforeStr + ConverterUtility.ConverterUtils.ConvertDoubleToString(Math.Log(dv, baseNum)) + afterLogStr;
         }

         int indexFirstStart = formulaStr.IndexOf(@"(");//index of first start bracket "("
         int indexFirstEnd = FindEndBracketIndex(formulaStr, indexFirstStart + 1); //index of paired end bracket ")"

         double result = 0;
         if (indexFirstStart == -1) //no "("
         {
            if (indexFirstEnd == -1) //no ")", directly calculate result
            {
               result = Calculator_Double(formulaStr);
               return ConverterUtility.ConverterUtils.ConvertDoubleToString(result);
            }
            else //there is ")", extract expression before it then calculate
            {
               string strBefore = formulaStr.Substring(0, indexFirstEnd);//get string before the first ")"
               result = Calculator_Double(strBefore);
               string restStr = formulaStr.Substring(indexFirstEnd + 1);//get rest of string
               string newFormulaStr = ConverterUtility.ConverterUtils.ConvertDoubleToString(result) + restStr;
               result = Calculator_Double(ParseFormulaString(newFormulaStr));
               return ConverterUtility.ConverterUtils.ConvertDoubleToString(result);
            }
         }
         else//there is "(", parse it further
         {
            if (indexFirstStart < indexFirstEnd)
            {
               string strBefore = formulaStr.Substring(0, indexFirstStart);//get string before the first "("
               string wrappedStr = formulaStr.Substring(indexFirstStart + 1, indexFirstEnd - indexFirstStart - 1);
               string restStr = formulaStr.Substring(indexFirstEnd + 1);//get rest of string
               string parsedRestStr = ParseFormulaString(wrappedStr);
               return strBefore + parsedRestStr + restStr;
            }
            else
            {
               string strBefore = formulaStr.Substring(0, indexFirstEnd);//get string before the first ")"
               result = Calculator_Double(strBefore);
               string restStr = formulaStr.Substring(indexFirstEnd + 1);//get rest of string
               string newFormulaStr = ConverterUtility.ConverterUtils.ConvertDoubleToString(result) + restStr;
               return ParseFormulaString(newFormulaStr);
            }
         }
      }

      private static int FindEndBracketIndex(string inputStr, int startIndex)
      {
         int startCount = 0;
         for (int i = startIndex; i < inputStr.Length; i++)
         {
            if (inputStr[i] == '(')
            {
               startCount++;
            }
            else if (inputStr[i] == ')')
            {
               if (startCount > 0)
                  startCount--;
               else
               {
                  return i;
               }
            }
         }
         return -1;
      }

      private static double Calculator_Double(string formulaStr)
      {
         formulaStr = formulaStr.ToLower();
         formulaStr = Regex.Replace(formulaStr, "e", Math.E.ToString());

         double result = 0;
         if (formulaStr.Contains("+"))
         {
            string[] segments = formulaStr.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments != null)
            {
               foreach (string segment in segments)
               {
                  if (segment.Contains("-") || segment.Contains("*") || segment.Contains("/")
                     || segment.Contains("^"))
                  {
                     result += Calculator_Double(segment);
                  }
                  else
                  {
                     result += double.Parse(RemoveDelimiters(segment));
                  }
               }
            }
         }
         else if (formulaStr.Contains("-"))
         {
            string[] segments = formulaStr.Split(new char[] { '-' });
            if (segments != null)
            {
               string oprtr = string.Empty;
               double tmp = 0;
               bool negativeSign = false;
               for (int i = 0; i < segments.Length; i++)
               {
                  if (segments[i] == string.Empty)
                  {
                     if (i != 0)
                        negativeSign = !negativeSign;
                     continue;
                  }

                  double tmp2 = 0;
                  if (segments[i].EndsWith("*") || segments[i].EndsWith("/") || segments[i].EndsWith("^"))
                  {
                     tmp2 = Calculator_Double(segments[i]);
                     oprtr = segments[i].Substring(segments[i].Length - 1);
                     double tmp3 = -Calculator_Double(segments[++i]);
                     double tmp4 = Calculator(tmp2, oprtr, tmp3);
                     if (i == 1)
                        tmp += tmp4;
                     else
                        tmp -= tmp4;
                     oprtr = string.Empty;
                  }
                  else if (segments[i].Contains("*") || segments[i].Contains("/")
                        || segments[i].Contains("^"))
                  {
                     if (i == 0 || negativeSign)
                        tmp2 = Calculator_Double(segments[i]);
                     else
                        tmp2 -= Calculator_Double(segments[i]);

                     tmp += tmp2;
                  }
                  else
                  {
                     if (i == 0 || negativeSign)
                        tmp2 = double.Parse(RemoveDelimiters(segments[i]));
                     else
                     {
                        tmp2 -= double.Parse(RemoveDelimiters(segments[i]));
                     }

                     tmp += tmp2;
                  }
                  negativeSign = false;
               }
               result = tmp;
            }
         }
         else if (formulaStr.Contains("*"))
         {
            result = 1;
            string[] segments = formulaStr.Split(new char[] { '*' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments != null)
            {
               foreach (string segment in segments)
               {
                  if (segment.Contains("/") || segment.Contains("^"))
                  {
                     result *= Calculator_Double(segment);
                  }
                  else
                  {
                     result *= double.Parse(RemoveDelimiters(segment));
                  }
               }
            }
         }
         else if (formulaStr.Contains("/"))
         {
            string[] segments = formulaStr.Split(new char[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments != null)
            {
               result = double.Parse(segments[0]);
               for (int i = 1; i < segments.Length; i++)
               {
                  result /= double.Parse(RemoveDelimiters(segments[i]));
               }
            }
         }
         else if (formulaStr.Contains("^"))
         {
            string[] segments = formulaStr.Split(new char[] { '^' }, StringSplitOptions.RemoveEmptyEntries);
            if (segments != null)
            {
               result = double.Parse(segments[0]);
               for (int i = 1; i < segments.Length; i++)
               {
                  result = Math.Pow(result, double.Parse(RemoveDelimiters(segments[i])));
               }
            }
         }
         else
         {
            try
            {
               result = double.Parse(RemoveDelimiters(formulaStr));
            }
            catch (Exception)
            {
            }
         }

         return result;
      }

      //calculate result for "a oprtr b"
      private static double Calculator(double a, string oprtr, double b)
      {
         double result = 0;
         if (oprtr == "+")
         {
            result = a + b;
         }
         else if (oprtr == "-")
         {
            result = a - b;
         }
         else if (oprtr == "*")
         {
            result = a * b;
         }
         else if (oprtr == "/")
         {
            if (b != 0)
               result = a / b;
         }
         else if (oprtr == "^")
         {
            result = Math.Pow(a, b);
         }
         return result;
      }

      private static string RemoveDelimiters(string origStr)
      {
         string[] splitedFactors = origStr.Split(new string[] { "::" }, StringSplitOptions.RemoveEmptyEntries);
         string newStr = splitedFactors.Last();
         return newStr;
      }

      public static string GetInstanceIDForATopologyType(string topType, UInt32 instID)
      {
         UInt16 instID_16 = Convert.ToUInt16(instID);
         if (topType == "TX")
         {
            instID = Convert.ToUInt32(((1 << 15) | instID_16));
         }
         return ConverterUtility.ConverterUtils.ConvertUInt32ToString(instID);
      }

      public static UInt32 GetNumericalInstanceIDFromHexString(string instID)
      {
         UInt16 tempInstID = Convert.ToUInt16(ConverterUtility.ConverterUtils.ConvertStringToUInt32(instID));
         UInt32 bitMask = Convert.ToUInt32(1 << 15);
         return Convert.ToUInt32(tempInstID & ~bitMask);
      }

      public static bool EncryptFile(string plainInFile, string encryptedOutFile, string password)
      {
         bool status = false;
         UnicodeEncoding uniEnc = new UnicodeEncoding();
         byte[] passkey = uniEnc.GetBytes(password);
         FileStream plainInStream = new FileStream(plainInFile, FileMode.Open, FileAccess.Read);
         FileStream encryptedOutStream = new FileStream(encryptedOutFile, FileMode.Create);
         RijndaelManaged RMCrypto = new RijndaelManaged();
         try
         {
            int byteRead;
            using (CryptoStream cs = new CryptoStream(encryptedOutStream, RMCrypto.CreateEncryptor(passkey, passkey), CryptoStreamMode.Write))
            {
               while ((byteRead = plainInStream.ReadByte()) != -1)
                  cs.WriteByte((byte)byteRead);
            }
            status = true;
         }
         catch (Exception ex)
         {
            Logger.Instance.Log(LogMsgTypes.Error, "Utilities", "Failed encrypting " + plainInFile + "\nGot the following exception:\n" + ex.ToString());
         }
         finally
         {
            plainInStream.Close();
            encryptedOutStream.Close();
         }
         return status;
      }

      public static bool DecryptFile(string encryptedInFile, string decryptedOutFile, string password)
      {
         bool status = false;
         UnicodeEncoding uniEnc = new UnicodeEncoding();
         byte[] passkey = uniEnc.GetBytes(password);
         FileStream encryptedInStream = new FileStream(encryptedInFile, FileMode.Open, FileAccess.Read);
         FileStream decryptedOutStream = new FileStream(decryptedOutFile, FileMode.Create);
         RijndaelManaged RMCrypto = new RijndaelManaged();
         try
         {
            int byteRead;
            using (CryptoStream cs = new CryptoStream(encryptedInStream, RMCrypto.CreateDecryptor(passkey, passkey), CryptoStreamMode.Read))
            {
               while ((byteRead = cs.ReadByte()) != -1)
                  decryptedOutStream.WriteByte((byte)byteRead);
            }
            status = true;
         }
         catch (Exception ex)
         {
            Logger.Instance.Log(LogMsgTypes.Error, "Utilities", "Failed decrypting " + encryptedInFile + "\nGot the following exception:\n" + ex.ToString());
         }
         finally
         {
            decryptedOutStream.Close();
            encryptedInStream.Close();
         }

         return status;
      }

      private static readonly Random getrandom = new Random();
      public static UInt32 CreateANewSGID()
      {
         lock (getrandom) // synchronize
         {
            return (UInt32)getrandom.Next();
         }
      }
   }
}