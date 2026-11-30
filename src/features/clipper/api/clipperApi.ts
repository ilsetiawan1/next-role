import type { ApplicationDto } from "@/features/shared/workspace-types";

export interface ExtractedJobDto {
  companyName: string;
  position: string;
  location: string | null;
  employmentType: string | null;
  salaryRange: string | null;
  jobSource: string | null;
  keyRequirements: string[];
  jdSnapshot: string;
}

export interface ExtractJobResponse {
  data: ExtractedJobDto;
  meta: {
    cached: boolean;
    quotaUsed: number;
    quotaLimit: number;
  };
}

async function parseApiJson(res: Response, fallbackError: string): Promise<Record<string, unknown>> {
  if (res.status === 413) {
    throw new Error("Ukuran gambar terlalu besar untuk diproses server. Coba pilih gambar lain.");
  }
  let json: Record<string, unknown> | null = null;
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status})`);
    }
    throw new Error("Respons server tidak valid. Silakan coba lagi.");
  }
  if (!res.ok) {
    const errObj = json?.error as { message?: string } | undefined;
    throw new Error(errObj?.message ?? fallbackError);
  }
  return json ?? {};
}

export async function extractJobWithAi(payload: {
  inputType: "RAW_TEXT" | "JOB_URL" | "POSTER_IMAGE";
  content?: string;
  imageBase64?: string;
  mimeType?: "image/png" | "image/jpeg" | "image/webp";
}): Promise<ExtractJobResponse> {
  const res = await fetch("/api/v1/parser/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = await parseApiJson(res, "Gagal mengekstrak lowongan dengan AI.");
  return json as unknown as ExtractJobResponse;
}

export async function createApplicationApi(payload: {
  companyName: string;
  position: string;
  location?: string | null;
  employmentType?: string | null;
  salaryRange?: string | null;
  jobSource?: string | null;
  jobUrl?: string | null;
  keyRequirements: string[];
  jdSnapshot?: string | null;
  recruiterName?: string | null;
  recruiterContact?: string | null;
}): Promise<ApplicationDto> {
  const res = await fetch("/api/v1/applications", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = await parseApiJson(res, "Gagal menyimpan lamaran.");
  return json.data as ApplicationDto;
}
