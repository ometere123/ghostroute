// Synthetic example directions for the "Try an example" chips. Made up for demonstration:
// they describe no real place, person or street.
export interface ExampleDirections {
  id: string;
  label: string;
  text: string;
}

export const EXAMPLE_DIRECTIONS: readonly ExampleDirections[] = [
  {
    id: 'blue-gate',
    label: 'Blue gate and kiosk',
    text: 'Start at the blue gate. Turn left at the big mango tree. Walk past the yellow kiosk, then stop at the green water tank.',
  },
  {
    id: 'red-church',
    label: 'Red church',
    text: 'From the bus stop, go straight until you see the red church. Turn right after the church and look for the white shop with the blue door.',
  },
  {
    id: 'market-arch',
    label: 'Market arch',
    text: 'Leave the market through the tall arch. Cross the footbridge, then the clinic is on your left.',
  },
];
