import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.use(express.json({ limit: '20mb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, geminiConfigured: Boolean(process.env.GEMINI_API_KEY) });
});

function isSafeGoogleImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith('.googleusercontent.com') ||
      host === 'googleusercontent.com' ||
      host.endsWith('.google.com')
    );
  } catch {
    return false;
  }
}

function resizeThumbnailLink(url: string, size: number): string {
  const clamped = Math.max(128, Math.min(1400, Math.round(size)));
  if (/=s\d+/.test(url)) {
    return url.replace(/=s\d+(-[a-zA-Z0-9]+)?$/, `=s${clamped}`);
  }
  return `${url}=s${clamped}`;
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(
    dataUrl.trim()
  );
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  return {
    mimeType: rawMime === 'image/jpg' ? 'image/jpeg' : rawMime,
    base64: match[2],
  };
}

function parseJsonSafely(rawText: string | undefined): Record<string, unknown> {
  const cleaned = (rawText || '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned || '{}') as Record<string, unknown>;
}

function extractDriveError(err: unknown): { status: number; message: string; fatal?: boolean } {
  if (err && typeof err === 'object') {
    const e = err as { status?: number; message?: string };
    const msg = e.message || 'Lỗi không xác định khi gọi AI.';
    if (
      msg.includes('free tier is not available') ||
      msg.includes('set up billing') ||
      msg.includes('project-unavailable')
    ) {
      return {
        status: 403,
        fatal: true,
        message:
          'Dự án hiện tại chưa bật gói thanh toán Gemini API (free tier không khả dụng). Hãy chọn khóa API có bật thanh toán trong Settings > Secrets để dùng AI soi nét & gắn thẻ. Bạn vẫn có thể dùng "Quét nhanh (gom trùng)", gán nhãn thư mục và tải ảnh về bình thường.',
      };
    }
    if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || e.status === 403) {
      return {
        status: 403,
        fatal: true,
        message: 'Khóa Gemini API chưa hợp lệ hoặc thiếu quyền. Hãy kiểm tra Settings > Secrets.',
      };
    }
    if (msg.includes('RESOURCE_EXHAUSTED') || e.status === 429) {
      return {
        status: 429,
        fatal: true,
        message:
          'Đã chạm giới hạn lượt gọi Gemini API. Hãy chờ ít phút hoặc nâng cấp khóa API trả phí trong Settings > Secrets.',
      };
    }
    return { status: e.status && e.status >= 400 ? e.status : 500, message: msg };
  }
  return { status: 500, message: 'Lỗi máy chủ khi phân tích ảnh.' };
}

// Authenticated Google Drive thumbnail proxy so browser canvas can read pixels without CORS issues
app.get('/api/drive/thumbnail', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const bearer = authHeader?.startsWith('Bearer ')
    ? authHeader
    : queryToken
      ? `Bearer ${queryToken}`
      : '';

  if (!bearer) {
    res.status(401).json({ error: 'Thiếu mã xác thực Google Drive.' });
    return;
  }

  const fileId = typeof req.query.fileId === 'string' ? req.query.fileId.trim() : '';
  if (!/^[a-zA-Z0-9_-]{6,140}$/.test(fileId)) {
    res.status(400).json({ error: 'Mã tệp Drive không hợp lệ.' });
    return;
  }

  const requestedSize = Number(req.query.size) || 480;
  const size = Math.max(128, Math.min(1400, Math.round(requestedSize)));

  try {
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=thumbnailLink,mimeType,size&supportsAllDrives=true`,
      { headers: { Authorization: bearer } }
    );

    if (metaRes.status === 401) {
      res.status(401).json({ error: 'Phiên đăng nhập Google Drive đã hết hạn.' });
      return;
    }

    if (metaRes.ok) {
      const meta = (await metaRes.json()) as {
        thumbnailLink?: string;
        mimeType?: string;
        size?: string;
      };

      if (meta.thumbnailLink && isSafeGoogleImageUrl(meta.thumbnailLink)) {
        const resized = resizeThumbnailLink(meta.thumbnailLink, size);
        let imgRes = await fetch(resized, { headers: { Authorization: bearer } });
        if (!imgRes.ok) {
          imgRes = await fetch(resized);
        }
        if (imgRes.ok) {
          const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
          if (contentType.startsWith('image/')) {
            const buffer = Buffer.from(await imgRes.arrayBuffer());
            res.setHeader('Content-Type', contentType);
            res.setHeader('Cache-Control', 'private, max-age=600');
            res.send(buffer);
            return;
          }
        }
      }

      // Fallback to direct file media only for reasonably sized raster images (<= 10MB)
      const fileSize = Number(meta.size || 0);
      const isBrowserImage =
        meta.mimeType &&
        ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(meta.mimeType);
      if (isBrowserImage && fileSize > 0 && fileSize <= 10 * 1024 * 1024) {
        const mediaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
          { headers: { Authorization: bearer } }
        );
        if (mediaRes.ok) {
          const buffer = Buffer.from(await mediaRes.arrayBuffer());
          res.setHeader('Content-Type', meta.mimeType || 'image/jpeg');
          res.setHeader('Cache-Control', 'private, max-age=600');
          res.send(buffer);
          return;
        }
      }
    }

    res.status(404).json({ error: 'Không thể tải ảnh xem trước từ Google Drive.' });
  } catch (err) {
    console.error('Thumbnail proxy error:', err);
    res.status(502).json({ error: 'Lỗi kết nối khi tải ảnh xem trước từ Google Drive.' });
  }
});

// Read-only streaming download route for original Google Drive photos (never deletes or modifies source files)
app.get('/api/drive/download', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader : '';
  if (!bearer) {
    res.status(401).json({ error: 'Thiếu mã xác thực Google Drive.' });
    return;
  }

  const fileId = typeof req.query.fileId === 'string' ? req.query.fileId.trim() : '';
  if (!/^[a-zA-Z0-9_-]{6,140}$/.test(fileId)) {
    res.status(400).json({ error: 'Mã tệp Drive không hợp lệ.' });
    return;
  }

  try {
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=name,mimeType&supportsAllDrives=true`,
      { headers: { Authorization: bearer } }
    );
    if (metaRes.status === 401) {
      res.status(401).json({ error: 'Phiên đăng nhập Google Drive đã hết hạn.' });
      return;
    }
    if (!metaRes.ok) {
      res.status(metaRes.status).json({ error: 'Không đọc được thông tin tệp từ Google Drive.' });
      return;
    }
    const meta = (await metaRes.json()) as { name?: string; mimeType?: string };
    const safeName = (meta.name || `${fileId}.jpg`).replace(/["\r\n/\\]/g, '_');

    const mediaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: bearer } }
    );
    if (!mediaRes.ok) {
      res.status(mediaRes.status).json({ error: 'Không tải được tệp gốc từ Google Drive.' });
      return;
    }

    res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
    const buffer = Buffer.from(await mediaRes.arrayBuffer());
    res.send(buffer);
  } catch (err) {
    console.error('Drive download proxy error:', err);
    res.status(502).json({ error: 'Lỗi kết nối khi tải ảnh gốc từ Google Drive.' });
  }
});

interface IncomingPhoto {
  id: string;
  name: string;
  captureTime?: string;
  dataUrl: string;
}

const GROUP_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    subGroups: {
      type: 'array',
      description: 'Danh sách các nhóm cảnh giống nhau thực sự sau khi AI kiểm tra trực quan.',
      items: {
        type: 'object',
        properties: {
          subGroupId: { type: 'integer' },
          title: {
            type: 'string',
            description: 'Tên ngắn gọn tiếng Việt mô tả khoảnh khắc/chủ thể (3-8 từ).',
          },
          summary: {
            type: 'string',
            description: 'Mô tả ngắn về sự giống nhau hoặc khác biệt chính trong nhóm.',
          },
          subject: {
            type: 'string',
            description: 'Chủ thể chính ngắn gọn (vd: Tân Tiến sĩ Nguyễn Văn A).',
          },
          setting: {
            type: 'string',
            description: 'Bối cảnh / góc máy ngắn gọn (vd: Sân khấu phông đỏ).',
          },
          content: {
            type: 'string',
            description: 'Nội dung / hành động / chữ trên bảng tên (vd: Nhận bằng Tiến sĩ).',
          },
        },
        required: ['subGroupId', 'title', 'summary', 'subject', 'setting', 'content'],
      },
    },
    photos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          subGroupId: {
            type: 'integer',
            description: 'ID của subGroup mà ảnh này thực sự thuộc về.',
          },
          differsIn: {
            type: 'string',
            enum: ['none', 'subject', 'setting', 'content', 'multiple'],
            description:
              'Nếu ảnh bị tách riêng vì không trùng với ảnh còn lại, ghi rõ khác ở yếu tố nào: subject (chủ thể), setting (bối cảnh), content (nội dung/chữ/hành động), multiple (nhiều yếu tố), hoặc none nếu trùng thật.',
          },
          sharpnessScore: {
            type: 'number',
            description: 'Điểm độ nét và chất lượng kỹ thuật từ 1.0 đến 10.0.',
          },
          exposureNote: {
            type: 'string',
            description: 'Nhận xét ánh sáng ngắn gọn bằng tiếng Việt (vd: Đủ sáng, Hơi tối, Cháy sáng).',
          },
          focusNote: {
            type: 'string',
            description: 'Nhận xét nét & biểu cảm (vd: Nét rõ, Hơi rung, Mắt nhắm, Out nét).',
          },
          recommendedRole: {
            type: 'string',
            enum: ['best', 'similar', 'blurry', 'unique'],
          },
          reason: {
            type: 'string',
            description: 'Giải thích ngắn 1 câu bằng tiếng Việt lý do giữ, trùng lặp, hoặc tách riêng (nêu rõ khác chủ thể / bối cảnh / nội dung nếu tách).',
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: '3 đến 6 thẻ ngắn gọn bằng tiếng Việt (chủ thể, bối cảnh, ánh sáng, chất lượng).',
          },
        },
        required: [
          'id',
          'subGroupId',
          'differsIn',
          'sharpnessScore',
          'exposureNote',
          'focusNote',
          'recommendedRole',
          'reason',
          'tags',
        ],
      },
    },
  },
  required: ['subGroups', 'photos'],
};

const TAG_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    photos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          sharpnessScore: { type: 'number' },
          exposureNote: { type: 'string' },
          focusNote: { type: 'string' },
          recommendedRole: {
            type: 'string',
            enum: ['best', 'blurry', 'unique'],
          },
          reason: { type: 'string' },
          tags: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: [
          'id',
          'sharpnessScore',
          'exposureNote',
          'focusNote',
          'recommendedRole',
          'reason',
          'tags',
        ],
      },
    },
  },
  required: ['photos'],
};

async function callGeminiWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('overloaded');
      if (!isRetryable || attempt === maxRetries) throw err;
      await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
    }
  }
  throw lastErr;
}

app.post('/api/ai/analyze-group', async (req: Request, res: Response) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Hãy kiểm tra Settings > Secrets.',
    });
    return;
  }

  const body = req.body as { photos?: IncomingPhoto[] };
  const photos = Array.isArray(body?.photos) ? body.photos.slice(0, 8) : [];
  if (photos.length === 0) {
    res.status(400).json({ error: 'Không có ảnh nào trong nhóm để phân tích.' });
    return;
  }

  const contentBlocks: Array<
    { type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }
  > = [
    {
      type: 'text',
      text: [
        'Bạn là biên tập viên ảnh sự kiện chuyên nghiệp (như Lightroom/Capture One).',
        'Tôi gửi các ảnh nghi ngờ trùng lặp để bạn SO SÁNH TRỰC QUAN cạnh nhau.',
        'QUY TẮC BẮT BUỘC — CHỈ gom 2 ảnh vào cùng 1 subGroupId khi CẢ 3 yếu tố sau đều GIỐNG NHAU:',
        '1. CHỦ THỂ (subject): phải là ĐÚNG cùng một người / nhóm người / vật thể (kiểm tra kỹ khuôn mặt, kính, tóc, vóc dáng, giới tính, trang phục, người trao bằng — TUYỆT ĐỐI KHÔNG gom 2 người khác nhau mặc lễ phục giống nhau!).',
        '2. BỐI CẢNH (setting): phải cùng vị trí, phông nền, góc chụp và bố cục khung hình.',
        '3. NỘI DUNG (content): phải cùng chữ/tên/ảnh chân dung trên màn LED hoặc bảng tên, cùng loại bằng cấp (vd Thạc sĩ vs Tiến sĩ), cùng hành động và khoảnh khắc.',
        'Nếu CHỈ CẦN 1 TRONG 3 yếu tố khác nhau → BẮT BUỘC tách sang subGroupId riêng, đặt recommendedRole = "unique", ghi rõ differsIn ("subject" | "setting" | "content" | "multiple"), và nêu cụ thể khác ở đâu trong reason.',
        'Khi thà tách nhầm còn hơn gom nhầm: đối với ảnh sự kiện, đánh dấu nhầm ảnh riêng biệt là trùng lặp là lỗi rất nghiêm trọng.',
        'Với mỗi subGroup có từ 2 ảnh thực sự trùng nhau: đặt differsIn = "none", chấm độ nét (sharpnessScore 1-10), ánh sáng, nét/mắt mở-nhắm, chọn đúng 1 ảnh đẹp nhất là "best", các ảnh còn lại là "similar" (hoặc "blurry" nếu mờ/rung/nhắm mắt rõ rệt).',
        'Với mỗi subGroup chỉ có 1 ảnh riêng biệt: đặt recommendedRole = "unique" (hoặc "blurry" nếu ảnh hỏng/mờ nặng).',
        'Gắn 3-5 thẻ (tags) ngắn gọn tiếng Việt tự nhiên (không có #) và giữ nguyên chính xác chuỗi id của từng ảnh.',
      ].join('\n'),
    },
  ];

  let validCount = 0;
  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    const parsed = typeof p.dataUrl === 'string' ? parseDataUrl(p.dataUrl) : null;
    if (!parsed) continue;
    validCount++;
    contentBlocks.push({
      type: 'text',
      text: `Ảnh #${i + 1} | id="${p.id}" | tên="${p.name}"${p.captureTime ? ` | thời điểm="${p.captureTime}"` : ''}`,
    });
    contentBlocks.push({
      type: 'image',
      mime_type: parsed.mimeType,
      data: parsed.base64,
    });
  }

  if (validCount === 0) {
    res.status(400).json({ error: 'Dữ liệu ảnh gửi lên không hợp lệ.' });
    return;
  }

  try {
    const result = await callGeminiWithRetry(() =>
      ai.interactions.create({
        model: 'gemini-helium',
        input: contentBlocks,
        system_instruction:
          'Trả về JSON hợp lệ hoàn toàn theo schema. Tất cả nội dung chữ phải viết bằng tiếng Việt ngắn gọn, rõ ràng, thực tế cho nhiếp ảnh gia.',
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: GROUP_RESPONSE_SCHEMA,
        },
      })
    );

    const parsed = parseJsonSafely(result.output_text);
    res.json(parsed);
  } catch (err) {
    console.error('AI analyze-group error:', err);
    const { status, message, fatal } = extractDriveError(err);
    res.status(status).json({ error: message, fatal: Boolean(fatal) });
  }
});

app.post('/api/ai/tag-photos', async (req: Request, res: Response) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Hãy kiểm tra Settings > Secrets.',
    });
    return;
  }

  const body = req.body as { photos?: IncomingPhoto[] };
  const photos = Array.isArray(body?.photos) ? body.photos.slice(0, 8) : [];
  if (photos.length === 0) {
    res.status(400).json({ error: 'Không có ảnh nào để gắn thẻ.' });
    return;
  }

  const contentBlocks: Array<
    { type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }
  > = [
    {
      type: 'text',
      text: [
        'Hãy phân tích từng bức ảnh dưới đây để tự động gắn thẻ tiếng Việt và đánh giá độ nét/ánh sáng.',
        'Mỗi ảnh trả về: sharpnessScore (1-10), exposureNote, focusNote, recommendedRole ("best" nếu đẹp nổi bật, "blurry" nếu mờ/hỏng/cháy sáng nặng, "unique" cho ảnh bình thường), reason (1 câu ngắn tiếng Việt), và tags (3-6 thẻ ngắn không có #).',
        'Giữ nguyên chính xác chuỗi id của từng ảnh.',
      ].join('\n'),
    },
  ];

  let validCount = 0;
  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    const parsed = typeof p.dataUrl === 'string' ? parseDataUrl(p.dataUrl) : null;
    if (!parsed) continue;
    validCount++;
    contentBlocks.push({
      type: 'text',
      text: `Ảnh #${i + 1} | id="${p.id}" | tên="${p.name}"`,
    });
    contentBlocks.push({
      type: 'image',
      mime_type: parsed.mimeType,
      data: parsed.base64,
    });
  }

  if (validCount === 0) {
    res.status(400).json({ error: 'Dữ liệu ảnh gửi lên không hợp lệ.' });
    return;
  }

  try {
    const result = await callGeminiWithRetry(() =>
      ai.interactions.create({
        model: 'gemini-helium',
        input: contentBlocks,
        system_instruction:
          'Trả về JSON hợp lệ hoàn toàn theo schema. Tất cả nội dung chữ bằng tiếng Việt tự nhiên, ngắn gọn.',
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: TAG_RESPONSE_SCHEMA,
        },
      })
    );

    const parsed = parseJsonSafely(result.output_text);
    res.json(parsed);
  } catch (err) {
    console.error('AI tag-photos error:', err);
    const { status, message, fatal } = extractDriveError(err);
    res.status(status).json({ error: message, fatal: Boolean(fatal) });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FramePick server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
