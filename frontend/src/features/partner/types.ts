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
