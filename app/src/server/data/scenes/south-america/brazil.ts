import { createCountry } from '../../../schema';
import { SceneTypes, Tags } from '#lib/enums.js';

export default createCountry({
	name: 'Brazil',
	scenes: [
		{
			name: 'Rio de Janeiro',
			type: SceneTypes.walk,
			videoID: 'm4pT1j2-c-s',
			tags: [Tags.day],
			offset: { start: 140 }
		}
	]
});
