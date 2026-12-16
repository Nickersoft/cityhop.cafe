export function getYouTubeLink(videoId?: string) {
	return `https://www.youtube.com/watch?v=${videoId}`;
}

export function getThumbnail(videoID: string, num = 3): string {
	return `https://img.youtube.com/vi/${videoID}/hq${num}.jpg`;
}
