export interface ShareRow {
  id: string;
  code: string;
  owner_id: string;
  type: "text" | "image" | "file";
  content?: string | null;
  file_path?: string | null;
  file_name?: string | null;
  file_size?: number | null;
  mime_type?: string | null;
  has_password?: boolean;
  one_time?: boolean;
  claimed_at?: string | null;
  expires_at?: string | null;
  ready?: boolean;
  metadata?: Record<string, unknown> | null;
  created_at?: string;
}

export function toShareDto(row: ShareRow) {
  const dto: Record<string, unknown> = {
    id: row.id,
    code: row.code,
    type: row.type,
    oneTime: Boolean(row.one_time),
    hasPassword: Boolean(row.has_password),
    expiresAt: row.expires_at || null,
    ready: row.ready !== false,
    createdAt: row.created_at || null,
  };

  if (row.type === "text") {
    dto.content = row.content || "";
  } else {
    dto.file = {
      name: row.file_name || "Shared file",
      size: Number(row.file_size || 0),
      mimeType: row.mime_type || "application/octet-stream",
    };
  }

  if (row.metadata && typeof row.metadata === "object") {
    if (typeof row.metadata.senderName === "string") dto.senderName = row.metadata.senderName;
    if (typeof row.metadata.message === "string") dto.message = row.metadata.message;
  }

  return dto;
}

/**
 * Owner folders let signed direct uploads follow the storage RLS convention.
 * Guest uploads use a reserved `guest/` prefix instead of an auth user id;
 * they are still private and only reachable through claim-share signed URLs.
 */
export function storagePath(ownerId: string | null, shareId: string, fileName: string): string {
  return `${ownerId || "guest"}/${shareId}/${fileName}`;
}
