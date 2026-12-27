// DRAFT sample content. Not field-tested: check signs, access, hours and coordinates on site.
export function sampleHunt() {
  return {
    title: 'DRAFT: South Bay Downtown Trail',
    description: 'Unverified sample hunt in downtown San José. Signs, access and coordinates have not been checked on site.',
    finishMessage: 'Trail complete! You traced downtown from the old pueblo plaza to the art museum.',
    start: {
      clues: [
        'Your trail begins in the oldest public space in California, in the middle of downtown San José.',
        'It was once the plaza mayor of a Spanish pueblo. Solve the riddle to mark it on your map.',
      ],
      questions: [{ id: 'start-q1', prompt: 'Which saint gives this city its name (in English)?',
        answers: ['Joseph', 'Saint Joseph', 'St Joseph', 'St. Joseph'],
        hint: 'In Spanish the name is José.' }],
    },
    checkpoints: [
      {
        id: 'plaza', name: 'Plaza de San José (formerly Plaza de César Chávez)', teaser: 'The old pueblo square',
        travelClue: 'Head for the long green square that splits Market Street in two.',
        lat: 37.33215, lng: -121.88958, radius: 75,
        clues: ['Look around the edges of the square for a sign that names it.'],
        questions: [{ id: 'plaza-q1', prompt: 'What is the name of this plaza?',
          answers: ['Plaza de San José', 'Plaza de César Chávez', 'César Chávez Plaza', 'San José Plaza'] }],
      },
      {
        id: 'palms', name: 'Circle of Palms', teaser: 'A ring of tall trees',
        travelClue: 'Go north up Market Street to a ring of tall trees that have fronds where branches should be.',
        puzzle: { id: 'palms-riddle', prompt: 'What kind of tree makes the ring?',
          answers: ['palm', 'palms', 'palm tree', 'palm trees'], hint: 'Think of warm beaches.' },
        lat: 37.33372, lng: -121.88962, radius: 40,
        clues: ['History is underfoot. Look down, at the centre of the ring.'],
        questions: [{ id: 'palms-q1', prompt: "Which state's seal is set into the pavement?",
          answers: ['California', 'State of California', 'CA'] }],
      },
      {
        id: 'museum', name: 'San José Museum of Art', teaser: 'Where the city keeps its art',
        travelClue: 'A few steps away stands a building that collects pictures, sculpture and ideas.',
        puzzle: { id: 'museum-riddle', prompt: 'What do we call a building that does that?',
          answers: ['museum', 'art museum', 'gallery', 'art gallery'], hint: 'It starts with M or G.' },
        lat: 37.33385, lng: -121.89005, radius: 40,
        clues: ['The name on the building tells you whose museum this is. You can answer from outside.'],
        questions: [{ id: 'museum-q1', prompt: "Which city is named in the museum's title?",
          answers: ['San José', 'City of San José'] }],
      },
    ],
  };
}
