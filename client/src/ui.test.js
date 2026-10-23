import { test, expect } from 'vitest';
import { $$, ago, ini } from './ui.jsx';

test('formats CAD cents', () => expect($$(123456, 'CAD')).toBe('CA$1,234.56'));
test('formats AUD cents', () => expect($$(50000, 'AUD')).toBe('A$500'));
test('initials', () => expect(ini('Rafi Ahmed')).toBe('RA'));
test('ago returns an ISO date', () => expect(ago(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/));
test('whole amounts have no .00', () => expect($$(100000, 'CAD')).toBe('CA$1,000'));
test('formats NZD', () => expect($$(250000, 'NZD')).toBe('NZ$2,500'));
test('formats BDT', () => expect($$(1500000, 'BDT')).toBe('৳15,000'));
test('formats zero cents correctly', () => expect($$(0, 'CAD')).toBe('CA$0'));
test('formats fractional cents rounded', () => expect($$(1999, 'USD')).toBe('$19.99'));
