export function normalizeText(value) {
    return value.replace(/\s+/g, " ").trim();
}
export function truncate(value, maxLength) {
    return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}
//# sourceMappingURL=dom-utils.js.map