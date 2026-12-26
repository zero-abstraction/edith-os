export type RecognitionMode =
  | "face_match"
  | "visual_lens"
  | "ocr_badge"
  | "voice"
  | "manual"
  | "preset";
export type EffortTier = "lite" | "standard" | "deep";

export interface VisualLensCandidate {
  kind: string;
  name: string;
  organization: string | null;
  title: string;
  source: string;
  link: string;
  thumbnail?: string | null;
}

export interface SearchHitPreview {
  kind: string;
  title: string;
  url: string;
  page_age?: string | null;
  highlights: string[];
}

export interface TargetProfile {
  id: string;
  name: string;
  organization: string | null;
  role_hint: string | null;
  descriptor: number[];
  avatar_data_url: string | null;
  is_preset: boolean;
  created_at: number;
}

export interface ApiStepMetric {
  api: string;
  endpoint: string;
  status: "ok" | "skipped" | "fallback_mcp" | "error";
  latency_ms: number;
  usage?: Record<string, unknown> | null;
  detail?: string | null;
}

export interface DossierData {
  full_name: string;
  headline_role: string;
  organization: string;
  location_or_affiliation: string;
  executive_summary: string;
  verified_profiles: Array<{
    platform: string;
    handle_or_title: string;
    url: string;
  }>;
  recent_moves: Array<{
    date_or_period: string;
    headline: string;
    summary: string;
    source_url: string;
  }>;
  conversation_starters: string[];
  credibility_signals: Array<{
    signal_type: string;
    assessment: string;
    source_url: string;
  }>;
}

export interface FinanceData {
  company_name: string;
  ticker_or_stage: string;
  market_summary: string;
  key_catalysts: string[];
  risk_factors: string[];
}

export interface CitationItem {
  title: string;
  url: string;
  snippet: string;
}

export interface ScanResponse {
  mode: "full_live" | "free_mcp";
  target_name: string;
  organization: string | null;
  disambiguation_warning?: string | null;
  recognition_mode: RecognitionMode;
  match_confidence: number;
  dossier: DossierData;
  finance: FinanceData | null;
  knowledge_cards: Array<Record<string, unknown>>;
  search_hits: SearchHitPreview[];
  extracted_pages: Array<{
    url: string;
    title: string;
    markdown_excerpt: string;
    char_count: number;
  }>;
  citations: CitationItem[];
  steps: ApiStepMetric[];
  usage_summary: { total_calls: number; estimated_spent_usd: number };
  raw_traces: Record<string, unknown>;
  cached?: boolean;
}

export interface FollowUpResponse {
  mode: string;
  answer: string;
  citations: Array<{ source?: string; title?: string; url: string; excerpts?: string[] }>;
  latency_ms: number;
  error?: string;
}

export interface VerifyClaimResponse {
  mode: string;
  verdict: string;
  analysis: string;
  citations: Array<{ source?: string; title?: string; url: string; excerpts?: string[] }>;
  latency_ms: number;
}

export type AssistantMode = "auto" | "fast" | "deep" | "finance";

export interface AssistantCitation {
  source?: string;
  title?: string;
  url: string;
  excerpts?: string[];
}

export interface AssistantResponse {
  route: string;
  answer: string;
  citations: AssistantCitation[];
  knowledge: Record<string, unknown> | null;
  latency_ms: number;
  usage_summary?: { total_calls: number; estimated_spent_usd: number };
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  route?: string;
  citations?: AssistantCitation[];
  knowledge?: Record<string, unknown> | null;
  latency_ms?: number;
  timestamp: string;
}

export type TtsVoice =
  | "en-GB-SoniaNeural"
  | "en-GB-RyanNeural"
  | "en-US-JennyNeural"
  | "en-US-GuyNeural"
  | "en-IN-NeerjaNeural";


