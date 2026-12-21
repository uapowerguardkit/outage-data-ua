module.exports = {
  id: 'cherkasy',
  affiliation: 'Черкаська область',
  skipInitialError: true,
  fetch: require('./source').fetchNews,
  parse: require('./parse'),
};
