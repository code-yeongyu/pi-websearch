export function requestUrl(input: string | URL | Request): string {
	return input instanceof Request ? input.url : String(input);
}
