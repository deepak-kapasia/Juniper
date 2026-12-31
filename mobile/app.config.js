// Native builds and the local preview keep the default root path.
module.exports = ({ config }) => {
  const baseUrl = process.env.EXPO_PUBLIC_PAGES_PATH;
  if (!baseUrl) return config;
  return { ...config, experiments: { ...config.experiments, baseUrl } };
};
