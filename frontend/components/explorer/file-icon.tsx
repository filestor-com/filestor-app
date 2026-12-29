import {
  File, FileText, FileJson, FileCode, FileImage, FileVideo, FileAudio,
  FileArchive, FileSpreadsheet, FileType, Presentation,
  Folder, FolderOpen, Link, HardDrive,
} from "lucide-react";

const ICON_MAP: Record<string, typeof File> = {
  // Plain / markup text.
  "text/plain": FileText, "text/markdown": FileText, "text/xml": FileCode,
  "application/xml": FileCode, "application/yaml": FileCode, "text/yaml": FileCode,
  // Code.
  "application/json": FileJson,
  "application/javascript": FileCode, "text/typescript": FileCode,
  "text/html": FileCode, "text/css": FileCode,
  "text/x-python": FileCode, "text/x-go": FileCode, "text/x-rust": FileCode,
  "text/x-java": FileCode, "text/x-c": FileCode, "text/x-c++": FileCode,
  "text/x-shellscript": FileCode,
  // Images.
  "image/png": FileImage, "image/jpeg": FileImage, "image/gif": FileImage,
  "image/svg+xml": FileImage, "image/webp": FileImage, "image/bmp": FileImage,
  // Audio / video.
  "video/mp4": FileVideo, "video/webm": FileVideo, "video/ogg": FileVideo,
  "audio/mpeg": FileAudio, "audio/ogg": FileAudio, "audio/wav": FileAudio,
  "audio/webm": FileAudio, "audio/mp4": FileAudio,
  // Archives.
  "application/zip": FileArchive, "application/gzip": FileArchive,
  "application/x-tar": FileArchive,
  // Spreadsheets — CSV, modern Excel, legacy Excel, ODS.
  "text/csv": FileSpreadsheet,
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": FileSpreadsheet,
  "application/vnd.ms-excel": FileSpreadsheet,
  "application/vnd.oasis.opendocument.spreadsheet": FileSpreadsheet,
  // Word processing — docx, doc, RTF, ODT.
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": FileText,
  "application/msword": FileText,
  "application/rtf": FileText,
  "application/vnd.oasis.opendocument.text": FileText,
  // Presentations — pptx, ppt, ODP.
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": Presentation,
  "application/vnd.ms-powerpoint": Presentation,
  "application/vnd.oasis.opendocument.presentation": Presentation,
  // PDF.
  "application/pdf": FileType,
};

interface FileIconProps {
  type: "file" | "directory" | "symlink" | "root";
  mimeType?: string | null;
  isOpen?: boolean;
  size?: number;
  className?: string;
}

export function FileIcon({ type, mimeType, isOpen, size = 18, className = "" }: FileIconProps) {
  if (type === "root") return <HardDrive size={size} className={`text-accent ${className}`} />;
  if (type === "directory") {
    const Icon = isOpen ? FolderOpen : Folder;
    return <Icon size={size} className={`text-accent ${className}`} />;
  }
  if (type === "symlink") return <Link size={size} className={`text-text-secondary ${className}`} />;
  const Icon = (mimeType && ICON_MAP[mimeType]) || File;
  return <Icon size={size} className={`text-text-secondary ${className}`} />;
}
