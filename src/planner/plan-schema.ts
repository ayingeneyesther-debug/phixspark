import { z } from "zod";
import { ANIMATION_STYLES, ASPECT_RATIOS, LANGUAGES } from "../domain/video-request.js";

export const videoSceneSchema = z.object({
  sceneNumber: z.number().int().positive(),
  durationSeconds: z.number().int().positive(),
  visualPrompt: z.string().trim().min(20).max(2000),
  narration: z.string().max(4000),
  transition: z.string().trim().max(160).optional(),
});

export const videoPlanSchema = z.object({
  title: z.string().trim().min(1).max(120),
  synopsis: z.string().trim().min(20).max(1200),
  language: z.enum(LANGUAGES),
  aspectRatio: z.enum(ASPECT_RATIOS),
  style: z.enum(ANIMATION_STYLES),
  visualStyle: z.string().trim().min(3).max(2100),
  scenes: z.array(videoSceneSchema).min(2).max(100),
});

export type VideoScene = z.infer<typeof videoSceneSchema>;
export type VideoPlan = z.infer<typeof videoPlanSchema>;
