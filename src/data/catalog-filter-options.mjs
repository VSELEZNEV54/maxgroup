import filterOptions from '../../backend/catalog/filter_options.json' with { type: 'json' };

export const driveOptions = filterOptions.drive;
export const fuelOptions = ['gasoline', 'diesel', 'hybrid', 'phev', 'erev', 'mhev', 'electric', 'gas']
  .map((value) => {
    const priority = filterOptions.fuel.findIndex((option) => option.value === value);
    return { ...filterOptions.fuel[priority], priority };
  });

const rules = Object.fromEntries(Object.entries(filterOptions).map(([field, options]) => [field,
  options.map(({ value, pattern }) => [value, new RegExp(pattern, 'i')]),
]));

export function fuelFor(car) {
  const source = car.calculator?.fuel;
  const hint = car.isSeriesHybrid ? 'erev' : { series: 'erev', mild: 'mhev', parallel: 'hybrid', ev: 'electric' }[source];
  const fields = [car.engine?.subtype, car.engine?.type || car.fuel, car.engine?.typeRaw,
    hint || (car.isHybrid || car.calculator?.hybrid ? 'hybrid' : car.isElectric ? 'electric' : '')];
  const text = fields.join(' ');
  return rules.fuel.find(([, pattern]) => pattern.test(text))?.[0];
}

export function driveFor(car) {
  return rules.drive.find(([, pattern]) => pattern.test(car.drive || ''))?.[0];
}
