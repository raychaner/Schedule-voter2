export default defineAppConfig({
  pages: [
    'pages/home/index',
    'pages/create/index',
    'pages/results/index',
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#F5FAF8',
    navigationBarTitleText: '哪天有空统计表',
    navigationBarTextStyle: 'black',
    navigationStyle: 'custom',
    backgroundColor: '#F5FAF8',
  },
  style: 'v2',
  sitemapLocation: 'sitemap.json',
})
