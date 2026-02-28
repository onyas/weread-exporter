import dayjs from 'dayjs';

export const formatTimeDuration = (durationInSeconds: number): string => {
	const hours: number = Math.floor(durationInSeconds / 3600);
	const minutes: number = Math.floor((durationInSeconds % 3600) / 60);
	return `${hours}小时${minutes}分钟`;
};

export const formatTimestampToDate = (timestamp: number): string => {
	return dayjs(timestamp * 1000).format('YYYY-MM-DD');
};

export const formatTimestamp = (timestamp: number, format: string): string => {
	return dayjs(timestamp * 1000).format(format);
};
