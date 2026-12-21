import { z } from 'zod';

const apiBaseUrlSchema = z
  .string()
  .trim()
  .min(1, 'NEXT_PUBLIC_API_BASE_URL is required')
  .refine(
    (val) => {
      if (val.startsWith('/') && !val.startsWith('//')) {
        return true;
      }
      try {
        const parsedUrl = new URL(val);
        return parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:';
      } catch {
        return false;
      }
    },
    {
      message:
        'NEXT_PUBLIC_API_BASE_URL must be an http(s) URL or a relative path starting with /',
    },
  )
  .transform((val) => (val.length > 1 ? val.replace(/\/+$/, '') : val));

const webEnvSchema = z.object({
  NEXT_PUBLIC_API_BASE_URL: apiBaseUrlSchema.default('http://localhost:3001/api/v1'),
});

const parsed = webEnvSchema.safeParse({
  NEXT_PUBLIC_API_BASE_URL:
    process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api/v1',
});

if (!parsed.success) {
  throw new Error(
    `Invalid web environment variables: ${parsed.error.issues.map((i) => i.message).join(', ')}`,
  );
}

export const webEnv = parsed.data;
