import { z } from 'zod';
import { CHAT_LIMITS } from '../constants/chat.js';
import { readChatAssistantDocument } from '../domain/chatAssistantDocument.js';
import { tripCommandPlanSchema } from './tripCommandPlan.js';

export const chatRoleSchema = z.enum(['system', 'user', 'assistant']);

export const chatToolNameSchema = z.literal('propose_trip_command_plan');

const httpsUrlSchema = z
  .string()
  .trim()
  .max(8192)
  .url()
  .refine((value) => /^https:\/\//i.test(value));

export const chatWebImageSchema = z.strictObject({
  imageUrl: httpsUrlSchema,
  thumbnailUrl: httpsUrlSchema.optional(),
  sourceUrl: httpsUrlSchema,
  caption: z.string().trim().min(1).max(500).optional(),
});

const ordinaryContent = z.string().trim().min(1).max(CHAT_LIMITS.messageLength);
const assistantMessageSchema = z.strictObject({
  role: z.literal('assistant'),
  content: z.union([
    ordinaryContent,
    z
      .string()
      .trim()
      .min(CHAT_LIMITS.messageLength + 1)
      .max(CHAT_LIMITS.tripPlanLength)
      .refine((content) => {
        const document = readChatAssistantDocument(content, true);
        if (document.kind !== 'proposal') {
          return false;
        }
        try {
          return tripCommandPlanSchema.safeParse(JSON.parse(document.json))
            .success;
        } catch {
          return false;
        }
      }),
  ]),
});

export const chatMessageSchema = z.union([
  z.strictObject({ role: chatRoleSchema, content: ordinaryContent }),
  assistantMessageSchema,
]);

export const chatRequestSchema = z.strictObject({
  messages: z.array(chatMessageSchema).min(1).max(CHAT_LIMITS.messages),
  model: z.string().trim().min(1).optional(),
  webSearch: z.boolean().optional(),
  /** Optional execution controls; omission preserves normal product defaults. */
  generateFollowUps: z.boolean().optional(),
  maxOutputTokens: z.number().int().min(1).max(4096).optional(),
  /** Tools the model may call. Absent means a plain text chat. */
  tools: z.array(chatToolNameSchema).max(1).optional(),
});

export const chatResponseSchema = z.strictObject({
  model: z.string().trim().min(1),
  message: assistantMessageSchema,
  webImages: z.array(chatWebImageSchema).max(CHAT_LIMITS.webImages).optional(),
  followUps: z.array(z.string().trim().min(1).max(160)).max(3).optional(),
  summary: z.string().max(8000).optional(),
  placeRecommendations: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        name: z.string().min(1).max(150),
        reason: z.string().min(1).max(240),
        sourceLabel: z.string().min(1).max(150),
        sourceUrl: z.url({ protocol: /^https?$/ }),
      }),
    )
    .max(4)
    .optional(),
  /** The validated tool call the message content was built from. */
  toolCall: z
    .strictObject({
      name: chatToolNameSchema,
      arguments: tripCommandPlanSchema,
    })
    .optional(),
});

export const chatToolProgressSchema = z.strictObject({
  tool: z.enum(['web_search', 'propose_trip_command_plan']),
  index: z.number().int().min(0).max(1023),
  status: z.enum(['running', 'completed', 'failed']),
});

export const chatStreamEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('status'),
    stage: z.enum(['waiting', 'generating']),
  }),
  z.strictObject({
    type: z.literal('text'),
    text: z.string().max(CHAT_LIMITS.messageLength),
  }),
  z.strictObject({ type: z.literal('summary'), text: z.string().max(8000) }),
  chatToolProgressSchema.extend({ type: z.literal('tool') }),
  z.strictObject({ type: z.literal('complete'), result: chatResponseSchema }),
  z.strictObject({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
]);
