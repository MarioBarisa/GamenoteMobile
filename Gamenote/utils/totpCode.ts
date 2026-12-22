export function normalizeTotpCode(value: string) {
    return value.replace(/[^0-9]/g, "").slice(0, 6);
}

export function totpQrMarkup(value: string) {
    const svg = value.replace(/^data:image\/svg\+xml(?:;utf-8)?,/i, "");
    if (svg.length > 256000 || !/<svg\b/i.test(svg) ||
        /<!DOCTYPE|<!ENTITY|<(?:style|script|image|foreignObject|use|a)\b|\b(?:href|style|on\w+)\s*=|url\s*\(/i.test(svg)) return "";
    return svg.replace(/<svg\b[^>]*>/i, tag => {
        if (/\bviewBox\s*=/.test(tag)) return tag;
        const width = tag.match(/\swidth\s*=\s*["']([\d.]+)(?:px)?["']/i)?.[1];
        const height = tag.match(/\sheight\s*=\s*["']([\d.]+)(?:px)?["']/i)?.[1];
        if (!width || !height || !(Number(width) > 0) || !(Number(height) > 0)) return tag;
        return tag.replace(/<svg/i, `<svg viewBox="0 0 ${width} ${height}"`);
    });
}

export function editedTotpCode(previous: string, text: string, start: number, end: number) {
    const suffix = previous.slice(end);
    if (text.startsWith(previous.slice(0, start)) && text.endsWith(suffix)) {
        const inserted = text.slice(start, text.length - suffix.length);
        if (inserted.replace(/\D/g, "").length === 6) return normalizeTotpCode(inserted);
    }
    if (text.startsWith(previous) && text.slice(previous.length).replace(/\D/g, "").length === 6) {
        return normalizeTotpCode(text.slice(previous.length));
    }
    return normalizeTotpCode(text);
}
