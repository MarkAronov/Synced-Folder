import { describe, expect, it } from 'vitest';
import { formatCountdown, formatTime, groupCode } from './format';

describe('formatCountdown', () => {
	it('formats minutes and zero-padded seconds', () => {
		expect(formatCountdown(5 * 60_000)).toBe('5:00');
		expect(formatCountdown(65_000)).toBe('1:05');
		expect(formatCountdown(9_000)).toBe('0:09');
	});
	it('rounds a partial second up so it never shows 0:00 while time remains', () => {
		expect(formatCountdown(1)).toBe('0:01');
		expect(formatCountdown(61_500)).toBe('1:02');
	});
	it('never goes negative', () => {
		expect(formatCountdown(0)).toBe('0:00');
		expect(formatCountdown(-5_000)).toBe('0:00');
	});
});

describe('groupCode', () => {
	it('splits a 6-digit code into two groups of three', () => {
		expect(groupCode('482913')).toBe('482 913');
	});
	it('leaves anything else untouched', () => {
		expect(groupCode('')).toBe('');
		expect(groupCode('123')).toBe('123');
	});
});

describe('formatTime', () => {
	it('renders a clock time with seconds', () => {
		expect(formatTime(Date.UTC(2026, 0, 1, 12, 34, 56))).toMatch(
			/\d{1,2}.\d{2}.\d{2}/,
		);
	});
});
