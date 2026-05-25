import { customAlphabet } from 'nanoid';

// 22 字符 URL-safe id;长度足够,无 - 和 _ 易读
const alphabet = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const nano = customAlphabet(alphabet, 22);

export const id = (prefix?: string) => (prefix ? `${prefix}_${nano()}` : nano());
