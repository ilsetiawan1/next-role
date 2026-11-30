import { generateObject } from "ai";
import { Prisma } from "@prisma/client";
import { AI_MODELS, getGoogleAI } from "@/config/ai";
import {
  ERROR_MESSAGES,
  getClipQuotaLimitForEmail,
  isGuestEmail,
  MAX_DAILY_AI_CLIPS,
} from "@/constants/application";
import { AppError } from "@/middlewares/error-handler";
import { isSameUtcDay } from "@/utils/date";
import { normalizeWhitespace } from "@/utils/format";
import { sha256Hex } from "@/utils/hash";
import { jobParserRepository } from "./job-parser.repository";
import {
  parsedJobPayloadSchema,
  type ExtractJobInput,
  type ParsedJobPayload,
} from "./job-parser.schema";

export interface JobParserRepositoryPort {
  findCacheByHash: typeof jobParserRepository.findCacheByHash;
  saveCache: typeof jobParserRepository.saveCache;
  getUserQuota: typeof jobParserRepository.getUserQuota;
  updateUserQuota: typeof jobParserRepository.updateUserQuota;
}

export type JobAiExtractor = (params: {
  rawText?: string;
  sourceUrl?: string;
  image?: { base64: string; mimeType: "image/png" | "image/jpeg" | "image/webp" };
}) => Promise<ParsedJobPayload>;
export type JobUrlFetcher = (url: string) => Promise<string>;

/**
 * Memvalidasi URL lowongan secara aman tanpa RegEx serta memblokir target privat/localhost.
 */
export function validateSafeJobUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(400, "Format URL lowongan tidak valid.", "INVALID_URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new AppError(400, "URL lowongan harus menggunakan protokol http atau https.", "INVALID_URL");
  }

  const host = parsed.hostname.toLowerCase();
  const blockedHosts = ["localhost", "127.0.0.1", "0.0.0.0", "::1"];
  const blockedPrefixes = ["10.", "127.", "169.254.", "192.168."];
  if (
    blockedHosts.includes(host) ||
    blockedPrefixes.some((prefix) => host.startsWith(prefix)) ||
    host.endsWith(".local")
  ) {
    throw new AppError(400, "Host URL tidak diizinkan.", "BLOCKED_URL");
  }

  return parsed;
}

/**
 * Mendeteksi nama platform sumber lowongan secara deterministik dari URL (Zero RegEx).
 */
export function inferJobSourceFromUrl(rawUrl: string): string | null {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    if (host === "threads.com" || host.endsWith(".threads.com") || host === "threads.net" || host.endsWith(".threads.net")) {
      return "Threads";
    }
    if (host === "instagram.com" || host.endsWith(".instagram.com")) return "Instagram";
    if (host === "linkedin.com" || host.endsWith(".linkedin.com")) return "LinkedIn";
    if (host.includes("jobstreet.")) return "JobStreet";
    if (host === "glints.com" || host.endsWith(".glints.com")) return "Glints";
    if (host === "kalibrr.com" || host.endsWith(".kalibrr.com")) return "Kalibrr";
    if (host === "dealls.com" || host.endsWith(".dealls.com")) return "Dealls";
    if (host === "karir.com" || host.endsWith(".karir.com")) return "Karir.com";
    if (host === "kitalulus.com" || host.endsWith(".kitalulus.com")) return "KitaLulus";
    if (host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com")) {
      return "X";
    }
    if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "TikTok";
    if (host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.com") {
      return "Facebook";
    }
    return null;
  } catch {
    return null;
  }
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .split("&amp;").join("&")
    .split("&quot;").join('"')
    .split("&#39;").join("'")
    .split("&#x27;").join("'")
    .split("&lt;").join("<")
    .split("&gt;").join(">")
    .split("&#x0a;").join("\n")
    .split("&#10;").join("\n");
}

function readTagAttribute(tag: string, attrName: string): string | null {
  const lower = tag.toLowerCase();
  const target = `${attrName.toLowerCase()}=`;
  let idx = lower.indexOf(target);
  while (idx !== -1) {
    const prev = idx > 0 ? lower[idx - 1] : " ";
    if (prev === " " || prev === "\t" || prev === "\n" || prev === "\r") {
      const valueStart = idx + target.length;
      const quote = tag[valueStart];
      if (quote === '"' || quote === "'") {
        const end = tag.indexOf(quote, valueStart + 1);
        if (end !== -1) {
          return decodeBasicHtmlEntities(tag.slice(valueStart + 1, end)).trim();
        }
      }
    }
    idx = lower.indexOf(target, idx + target.length);
  }
  return null;
}

/**
 * Mengekstrak metadata OpenGraph (og:title, og:description) dari HTML tanpa RegEx.
 * Sangat membantu untuk halaman SPA seperti Threads, Instagram, dan portal loker modern.
 */
export function extractOpenGraphMeta(html: string): string {
  const lower = html.toLowerCase();
  const collected: string[] = [];
  const seen = new Set<string>();
  const targetKeys = new Set([
    "og:title",
    "og:description",
    "twitter:title",
    "twitter:description",
    "description",
  ]);

  let cursor = 0;
  while (cursor < lower.length) {
    const start = lower.indexOf("<meta", cursor);
    if (start === -1) break;
    const end = html.indexOf(">", start);
    if (end === -1) break;

    const tag = html.slice(start, end + 1);
    const key = (readTagAttribute(tag, "property") ?? readTagAttribute(tag, "name") ?? "").toLowerCase();
    if (targetKeys.has(key)) {
      const content = readTagAttribute(tag, "content");
      if (content && content.length >= 4 && !seen.has(content)) {
        seen.add(content);
        collected.push(content);
      }
    }
    cursor = end + 1;
  }

  return normalizeWhitespace(collected.join(" \n "));
}

/**
 * Mengambil teks polos dari HTML tanpa RegEx (Zero RegEx Policy).
 */
export function stripHtmlToText(html: string): string {
  const lower = html.toLowerCase();
  const output: string[] = [];
  let i = 0;
  let inTag = false;

  while (i < html.length) {
    if (!inTag && html[i] === "<") {
      if (lower.startsWith("<script", i)) {
        const endIdx = lower.indexOf("</script>", i);
        i = endIdx === -1 ? html.length : endIdx + 9;
        continue;
      }
      if (lower.startsWith("<style", i)) {
        const endIdx = lower.indexOf("</style>", i);
        i = endIdx === -1 ? html.length : endIdx + 8;
        continue;
      }
      inTag = true;
      output.push(" ");
      i += 1;
      continue;
    }

    if (inTag) {
      if (html[i] === ">") {
        inTag = false;
      }
      i += 1;
      continue;
    }

    const ch = html[i];
    output.push(ch === "\n" || ch === "\r" || ch === "\t" ? " " : ch);
    i += 1;
  }

  return normalizeWhitespace(output.join(""));
}

async function defaultFetchJobUrl(url: string): Promise<string> {
  const safeUrl = validateSafeJobUrl(url);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(safeUrl.toString(), {
      signal: controller.signal,
      headers: {
        "User-Agent": "NextRoleJobClipper/1.0",
        Accept: "text/html, text/plain;q=0.9",
      },
    });

    if (!res.ok) {
      throw new AppError(
        422,
        "Halaman lowongan tidak dapat diakses otomatis. Silakan copy-paste teks lowongan secara langsung.",
        "URL_FETCH_FAILED"
      );
    }

    const html = await res.text();
    const metaText = extractOpenGraphMeta(html);
    const bodyText = stripHtmlToText(html);
    const combined = normalizeWhitespace(
      metaText ? `${metaText}\n\n${bodyText}` : bodyText
    ).slice(0, 20000);
    if (combined.length < 25) {
      throw new AppError(
        422,
        "Konten teks lowongan tidak ditemukan dari URL tersebut. Silakan paste teks lowongan secara langsung.",
        "URL_EMPTY_CONTENT"
      );
    }
    return combined;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      422,
      "Gagal mengambil halaman lowongan. Silakan copy-paste teks lowongan secara langsung.",
      "URL_FETCH_FAILED"
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function defaultAiExtract(params: {
  rawText?: string;
  sourceUrl?: string;
  image?: { base64: string; mimeType: "image/png" | "image/jpeg" | "image/webp" };
}): Promise<ParsedJobPayload> {
  const google = getGoogleAI();
  const baseInstructions = [
    "Ekstrak informasi lowongan kerja berikut ke format JSON terstruktur.",
    "Jangan mengarang data. Jika informasi tidak disebutkan (misal gaji atau lokasi), isi null.",
    "Normalisasi employmentType menjadi 'Remote', 'Hybrid', atau 'On-Site' jika sistem kerja disebutkan (misal 'Full (remote)' -> 'Remote').",
    "Isi jobSource dengan nama platform sumber lowongan secara spesifik jika terdeteksi dari URL atau teks (misal 'Threads', 'Instagram', 'LinkedIn', 'JobStreet', 'Glints', 'Dealls', atau nama portal).",
    "Jika nama perusahaan tidak disebut eksplisit pada postingan media sosial, gunakan nama akun/penyelenggara yang tertera tanpa mengarang nama PT.",
    "Isi keyRequirements dengan maksimal 8 poin syarat/keahlian utama yang singkat.",
    "Isi jdSnapshot dengan arsip teks deskripsi lowongan yang bersih, utuh, dan rapi (termasuk cara melamar/kontak jika ada).",
  ].join("\n");

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      if (params.image) {
        const imageBuffer = Buffer.from(params.image.base64, "base64");
        const { object } = await generateObject({
          model: google(AI_MODELS.PARSER_AND_DRAFT),
          schema: parsedJobPayloadSchema,
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: `${baseInstructions}\nBaca teks dan informasi pada gambar poster/screenshot lowongan kerja ini.`,
                },
                {
                  type: "image",
                  image: imageBuffer,
                  mediaType: params.image.mimeType,
                },
              ],
            },
          ],
        });
        return parsedJobPayloadSchema.parse(object);
      }

      const prompt = [
        baseInstructions,
        params.sourceUrl ? `URL Sumber: ${params.sourceUrl}` : "",
        "--- TEKS LOWONGAN ---",
        (params.rawText ?? "").slice(0, 18000),
      ]
        .filter(Boolean)
        .join("\n");

      const { object } = await generateObject({
        model: google(AI_MODELS.PARSER_AND_DRAFT),
        schema: parsedJobPayloadSchema,
        prompt,
      });
      return parsedJobPayloadSchema.parse(object);
    } catch (error) {
      lastError = error;
    }
  }

  console.error("[JOB_PARSER_AI_ERROR]", lastError);
  throw new AppError(
    502,
    "AI gagal mengekstrak data lowongan. Silakan coba lagi atau lengkapi form secara manual.",
    "AI_EXTRACTION_FAILED"
  );
}

export interface ExtractJobResult {
  data: ParsedJobPayload;
  meta: {
    cached: boolean;
    quotaUsed: number;
    quotaLimit: number;
  };
}

export function createJobParserService(deps?: {
  repo?: JobParserRepositoryPort;
  aiExtract?: JobAiExtractor;
  fetchUrl?: JobUrlFetcher;
  now?: () => Date;
}) {
  const repo = deps?.repo ?? jobParserRepository;
  const aiExtract = deps?.aiExtract ?? defaultAiExtract;
  const fetchUrl = deps?.fetchUrl ?? defaultFetchJobUrl;
  const getNow = deps?.now ?? (() => new Date());

  return {
    async extract(userId: string, input: ExtractJobInput): Promise<ExtractJobResult> {
      const normalizedContent =
        input.inputType === "POSTER_IMAGE"
          ? (input.imageBase64 ?? "")
          : normalizeWhitespace(input.content ?? "");
      const contentHash = sha256Hex(`${input.inputType}:${normalizedContent}`);
      const now = getNow();

      const quotaRecord = await repo.getUserQuota(userId);
      if (!quotaRecord) {
        throw new AppError(401, ERROR_MESSAGES.UNAUTHORIZED, "UNAUTHORIZED");
      }

      const quotaLimit = quotaRecord.email
        ? getClipQuotaLimitForEmail(quotaRecord.email)
        : MAX_DAILY_AI_CLIPS;
      const sameDay = isSameUtcDay(quotaRecord.lastClipResetAt, now);
      const currentQuotaUsed = sameDay ? quotaRecord.dailyAiClipsCount : 0;

      // 1. Cek cache deduplikasi SHA-256 (cache hit = 0 panggilan Gemini & 0 pengurangan kuota)
      const cached = await repo.findCacheByHash(contentHash);
      if (cached) {
        const parsedCache = parsedJobPayloadSchema.safeParse(cached.parsedPayload);
        if (parsedCache.success) {
          return {
            data: parsedCache.data,
            meta: {
              cached: true,
              quotaUsed: currentQuotaUsed,
              quotaLimit,
            },
          };
        }
      }

      // 2. Cek batas kuota harian (2 klip untuk Mode Demo, 5 klip/hari untuk akun terdaftar)
      if (currentQuotaUsed >= quotaLimit) {
        const message =
          quotaRecord.email && isGuestEmail(quotaRecord.email)
            ? `Kuota Mode Demo (${quotaLimit} klip AI) telah tercapai. Masuk dengan Google untuk mendapatkan ${MAX_DAILY_AI_CLIPS} klip/hari.`
            : ERROR_MESSAGES.QUOTA_EXCEEDED;
        throw new AppError(429, message, "RATE_LIMITED");
      }

      // 3. Ekstraksi AI sesuai tipe input (POSTER_IMAGE / JOB_URL / RAW_TEXT)
      let extracted: ParsedJobPayload;
      if (input.inputType === "POSTER_IMAGE" && input.imageBase64 && input.mimeType) {
        extracted = await aiExtract({
          image: { base64: input.imageBase64, mimeType: input.mimeType },
        });
      } else {
        const sourceUrl =
          input.inputType === "JOB_URL"
            ? validateSafeJobUrl(input.content ?? "").toString()
            : undefined;
        const rawText = sourceUrl ? await fetchUrl(sourceUrl) : normalizedContent;
        extracted = await aiExtract({ rawText, sourceUrl });
        if (sourceUrl) {
          const inferredSource = inferJobSourceFromUrl(sourceUrl);
          if (
            inferredSource &&
            (!extracted.jobSource || extracted.jobSource.toLowerCase() === "lainnya")
          ) {
            extracted = { ...extracted, jobSource: inferredSource };
          }
        }
      }

      // 5. Simpan ke JobParseCache dan perbarui kuota harian user
      await repo.saveCache({
        contentHash,
        inputType: input.inputType,
        parsedPayload: extracted as unknown as Prisma.InputJsonValue,
        modelVersion: AI_MODELS.PARSER_AND_DRAFT,
      });

      const nextQuotaUsed = currentQuotaUsed + 1;
      await repo.updateUserQuota(
        userId,
        nextQuotaUsed,
        sameDay ? quotaRecord.lastClipResetAt : now
      );

      return {
        data: extracted,
        meta: {
          cached: false,
          quotaUsed: nextQuotaUsed,
          quotaLimit,
        },
      };
    },
  };
}

export const jobParserService = createJobParserService();
