/**
 * 产品目录（M14）：按厂商树形展开「产品 → CLI / 控制台 / 资源查询」。
 *
 * 设计原则：
 *  - 只声明事实：产品名、对应 CLI 二进制、控制台入口、可选的只读查询模板；
 *  - 资源状态不臆造：能查的给 [查询]（复用 M5 只读模板执行），查不了的明确「未接入」；
 *  - 查询模板必须已存在于 scoped-exec 的 COMMAND_TEMPLATES，测试会校验。
 */

export const PRODUCT_VENDORS = Object.freeze([
  {
    id: 'tencent',
    name: 'Tencent Cloud',
    name_zh: '腾讯云',
    console_root: 'https://console.cloud.tencent.com',
    products: [
      { id: 'cloudbase', name: 'CloudBase', name_zh: '云开发', cliBin: 'tcb', console_url: 'https://console.cloud.tencent.com/tcb', query: { vendor: 'tcb', templateId: 'envs', label: '环境列表' } },
      { id: 'lighthouse', name: 'Lighthouse', name_zh: '轻量应用服务器', cliBin: 'tccli', console_url: 'https://console.cloud.tencent.com/lighthouse', query: { vendor: 'tccli', templateId: 'lighthouse', label: '实例列表' } },
      { id: 'scf', name: 'SCF', name_zh: '云函数', cliBin: 'tccli', console_url: 'https://console.cloud.tencent.com/scf', query: { vendor: 'tccli', templateId: 'scf-list', label: '函数列表' } },
      { id: 'cvm', name: 'CVM', name_zh: '云服务器', cliBin: 'tccli', console_url: 'https://console.cloud.tencent.com/cvm', query: { vendor: 'tccli', templateId: 'cvm-list', label: '实例列表' } },
    ],
  },
  {
    id: 'aliyun',
    name: 'Alibaba Cloud',
    name_zh: '阿里云',
    console_root: 'https://home.console.aliyun.com',
    products: [
      { id: 'fc', name: 'Function Compute', name_zh: '函数计算', cliBin: 's', console_url: 'https://fc.console.aliyun.com' },
      { id: 'swas', name: 'Simple Application Server', name_zh: '轻量应用服务器', cliBin: 'aliyun', console_url: 'https://swas.console.aliyun.com' },
      { id: 'oss', name: 'OSS', name_zh: '对象存储', cliBin: 'aliyun', console_url: 'https://oss.console.aliyun.com' },
    ],
  },
  {
    id: 'aws',
    name: 'AWS',
    name_zh: '亚马逊云科技',
    console_root: 'https://console.aws.amazon.com',
    products: [
      { id: 'lambda', name: 'Lambda', name_zh: '无服务器函数', cliBin: 'sam', console_url: 'https://console.aws.amazon.com/lambda/home', query: { vendor: 'aws', templateId: 'lambda-list', label: '函数列表' } },
      { id: 'amplify', name: 'Amplify', name_zh: '前端全栈托管', cliBin: 'amplify', console_url: 'https://console.aws.amazon.com/amplify/home' },
      { id: 'beanstalk', name: 'Elastic Beanstalk', name_zh: '应用部署', cliBin: 'eb', console_url: 'https://console.aws.amazon.com/elasticbeanstalk/home' },
      { id: 's3', name: 'S3', name_zh: '对象存储', cliBin: 'aws', console_url: 'https://console.aws.amazon.com/s3', query: { vendor: 'aws', templateId: 's3-ls', label: '存储桶列表' } },
    ],
  },
  {
    id: 'azure',
    name: 'Microsoft Azure',
    name_zh: '微软 Azure',
    console_root: 'https://portal.azure.com',
    products: [
      { id: 'functions', name: 'Azure Functions', name_zh: '无服务器函数', cliBin: 'func', console_url: 'https://portal.azure.com/#browse/Microsoft.Web%2Fsites', query: { vendor: 'az', templateId: 'funcapp-list', label: '函数应用列表' } },
      { id: 'swa', name: 'Static Web Apps', name_zh: '静态 Web 应用', cliBin: 'swa', console_url: 'https://portal.azure.com/#browse/Microsoft.Web%2FstaticSites' },
      { id: 'appservice', name: 'App Service', name_zh: 'Web 应用托管', cliBin: 'az', console_url: 'https://portal.azure.com/#browse/Microsoft.Web%2Fsites' },
    ],
  },
  {
    id: 'gcp',
    name: 'Google Cloud',
    name_zh: '谷歌云',
    console_root: 'https://console.cloud.google.com',
    products: [
      { id: 'cloudrun', name: 'Cloud Run', name_zh: '无服务器容器', cliBin: 'gcloud', console_url: 'https://console.cloud.google.com/run', query: { vendor: 'gcloud', templateId: 'run-list', label: '服务列表' } },
      { id: 'firebase', name: 'Firebase', name_zh: '应用托管', cliBin: 'firebase', console_url: 'https://console.firebase.google.com', query: { vendor: 'firebase', templateId: 'projects', label: '项目列表' } },
      { id: 'gke', name: 'GKE', name_zh: 'Kubernetes 服务', cliBin: 'kubectl', console_url: 'https://console.cloud.google.com/kubernetes' },
    ],
  },
  {
    id: 'huawei',
    name: 'Huawei Cloud',
    name_zh: '华为云',
    console_root: 'https://console.huaweicloud.com',
    products: [
      { id: 'functiongraph', name: 'FunctionGraph', name_zh: '函数工作流', cliBin: 'hcloud', console_url: 'https://console.huaweicloud.com/functiongraph' },
      { id: 'modelarts', name: 'ModelArts', name_zh: 'AI 开发平台', cliBin: 'hcloud', console_url: 'https://console.huaweicloud.com/modelarts' },
    ],
  },
  {
    id: 'volc',
    name: 'Volcengine',
    name_zh: '火山引擎',
    console_root: 'https://console.volcengine.com',
    products: [
      { id: 'vefaas', name: 'veFaaS', name_zh: '函数服务', cliBin: 'volc', console_url: 'https://console.volcengine.com/vefaas' },
    ],
  },
])

export function productCount() {
  return PRODUCT_VENDORS.reduce(function (sum, vendor) { return sum + vendor.products.length }, 0)
}
