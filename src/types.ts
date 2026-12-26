export type MarkStatus = 'unreviewed' | 'keep' | 'duplicate' | 'blurry';

export type RecommendedRole = 'best' | 'similar' | 'blurry' | 'unique';

export interface DriveMediaMetadata {
  width?: number;
  height?: number;
  time?: string;
  cameraMake?: string;
  cameraModel?: string;
  exposureTime?: number;
  aperture?: number;
  isoSpeed?: number;
  focalLength?: number;
}

export interface DrivePhoto {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  source?: 'drive' | 'local';
  localFile?: File;
  localPreviewUrl?: string;
  thumbnailLink?: string;
  webViewLink?: string;
  createdTime?: string;
  modifiedTime?: string;
  description?: string;
  appProperties?: Record<string, string>;
  parents?: string[];
  imageMediaMetadata?: DriveMediaMetadata;
  canEdit?: boolean;
  canMove?: boolean;

  // Derived timestamp (epoch ms) from EXIF time or createdTime
  captureMs: number;
  captureLabel: string;

  // Client-side perceptual features (compact for 2,000+ photos)
  dHash?: string;
  dHashHi?: number;
  dHashLo?: number;
  aHashHi?: number;
  aHashLo?: number;
  colorHist?: number[];
  localGrid?: Uint8Array;
  localGridW?: number;
  localGridH?: number;
  localChroma?: Int8Array;
  localChromaW?: number;
  localChromaH?: number;
  aspectRatio?: number;
  folderPath?: string;
  loadFailed?: boolean;

  // AI analysis results
  aiAnalyzed?: boolean;
  sharpnessScore?: number;
  exposureNote?: string;
  focusNote?: string;
  recommendedRole?: RecommendedRole;
  aiReason?: string;
  differsIn?: 'none' | 'subject' | 'setting' | 'content' | 'multiple';
  tags: string[];

  // Grouping & user decision
  groupId?: string;
  duplicateOfId?: string;
  duplicateOfName?: string;
  similarityToBest?: number;
  folderLabel?: string;
  mark: MarkStatus;
  syncedToDrive?: boolean;
}

export interface SimilarityGroup {
  id: string;
  title: string;
  summary: string;
  photoIds: string[];
  source: 'local' | 'ai';
  avgSimilarity?: number;
  maxSimilarity?: number;
  anchorPhotoId?: string;
  firstCaptureMs?: number;
  lastCaptureMs?: number;
  subject?: string;
  setting?: string;
  content?: string;
}

export interface DriveFolderInfo {
  id: string;
  name: string;
  source?: 'drive' | 'local';
  webViewLink?: string;
  canAddChildren?: boolean;
  canMoveChildren?: boolean;
  shared?: boolean;
}

export interface DriveFolderListItem {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
  shared?: boolean;
}

export type WorkspaceTab = 'groups' | 'all' | 'keep' | 'flagged';

export type OrganizeMode = 'shortcut' | 'copy';

export type ScanMode = 'local' | 'ai-groups' | 'ai-all';

export type SensitivityPreset = 'strict' | 'balanced' | 'relaxed';

export type GridDensity = 'comfortable' | 'compact' | 'large';

export interface ConfirmActionConfig {
  title: string;
  description: string;
  details: string[];
  confirmLabel: string;
  danger?: boolean;
  inputLabel?: string;
  inputDefaultValue?: string;
  inputPlaceholder?: string;
  onConfirm: (inputValue?: string) => Promise<void>;
}

export interface ScanProgress {
  phase:
    | 'idle'
    | 'hashing'
    | 'clustering'
    | 'ai-groups'
    | 'ai-tags'
    | 'writing-drive'
    | 'downloading'
    | 'done'
    | 'error';
  current: number;
  total: number;
  label: string;
}
