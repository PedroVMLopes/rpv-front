/** Discord and a few other in-app browsers keep the auth cookie to themselves. */
export function isInAppBrowser(userAgent: string): boolean {
    return /Discord|Instagram|FBAN|FBAV|Line\//i.test(userAgent);
}
