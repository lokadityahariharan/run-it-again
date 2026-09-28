import type { PublicQuestion, Question, Reveal } from "./types";

export function toPublic(question: Question, clip = question.clip): PublicQuestion {
	return { type: question.type, prompt: question.prompt, choices: question.choices, clip };
}

export function grade(question: Question, chosen: string | null, evidence = question.evidence): Reveal {
	return { correct: chosen !== null && chosen === question.answer, answer: question.answer, detail: question.detail, evidence };
}
