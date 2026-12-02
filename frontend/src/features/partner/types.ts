import type { ProjectStatus } from "../projects/types";
import type { ReleaseCategory } from "../projects/ProjectReleasePanel";

// 협력업체 화면 API(/api/partner) 응답 모양 — backend/app/schemas/partner.py 와 같다.

export interface PartnerProject {
  id: number;
  name: string;
  client_name: string;
  status: ProjectStatus;
  start_date: string | null;
  end_date: string | null;
  progress_percent: number;
}

export interface PartnerFile {
  id: number;
  category: ReleaseCategory;
  group: "bin" | "src" | null;
  filename: string;
  file_size: number;
}

export interface PartnerRelease {
  id: number;
  version: string;
  release_date: string;
  categories: ReleaseCategory[];
  files: PartnerFile[];
}

export interface PartnerProjectDetail extends PartnerProject {
  memo: string | null;
  stages: { id: number; name: string; start_date: string | null; end_date: string | null; progress_percent: number }[];
  notes: { id: number; parent_id: number | null; note_date: string; content: string; author_name: string | null; created_at: string }[];
  releases: PartnerRelease[];
  bom_shared: boolean;
  bom_qty_write: boolean;
}

export interface PartnerBomLine {
  id: number;
  code: string | null;
  item_name: string;
  quantity: number;
  note: string | null;
}

/** 협력업체 계정 (설정 › 협력업체 계정, /api/partner-accounts) */
export interface PartnerAccount {
  id: number;
  company_name: string;
  contact_name: string | null;
  login_id: string;
  access_start: string;
  access_end: string;
  is_active: boolean;
  usable: boolean;
  created_at: string;
}
