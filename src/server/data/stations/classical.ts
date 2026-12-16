import { createGenre } from '../../schema';

export const classical = createGenre({
	name: 'Classical',
	icon: 'Metronome',
	stations: {
		baroque: {
			name: 'Baroque Classical Radio',
			displayName: 'Baroque Music for Studying & Brain Power',
			trackID: 'UFXhwgY7mug',
			live: false
		},
		chinese: {
			displayName: 'Classical Chinese Radio',
			name: 'Relaxing With Chinese Bamboo Flute, Guzheng, Erhu | Instrumental Music Collection',
			trackID: 'XmBji07OtwA',
			live: false
		}
	}
});
