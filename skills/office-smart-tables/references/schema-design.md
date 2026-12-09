# Schema 设计参考

## 模板

### project-tasks（项目任务）

- 字段：任务名称、状态（未开始/进行中/阻塞/完成）、负责人、截止日期、优先级（P0/P1/P2）、进度；
- 视图：网格、按状态看板、按截止日期日历；
- 公式：`IF(AND(due < TODAY(), status != "完成"), "逾期", "正常")`。

### crm-followup（客户跟进）

- 字段：客户、联系人、阶段（线索/沟通/方案/谈判/成交/流失）、下次跟进、预计金额、负责人；
- 视图：网格、按阶段看板；
- 公式：`DAYS(next_follow, TODAY())`。

### content-calendar（内容日历）

- 字段：标题、渠道、状态、发布日期、负责人、素材链接；
- 视图：发布日历、网格、按状态看板。

### inventory（库存台账）

- 字段：SKU、名称、分类、当前库存、安全库存、单价；
- 视图：网格；
- 公式：`IF(stock <= safety, "需补货", "充足")`。

## 通用字段类型

`text / longtext / select / multiselect / number / percent / date / user / link / formula`

## 引擎映射提示

- APITable：字段类型按 FieldType；关联字段先建目标表；
- Grist：公式用 Python；列表类型用 Ref/ReferenceList；
- Teable：字段类型用 Teable FieldType；视图筛选需另建 filter；
- Baserow：字段类型用 Baserow field type；公式字段先建列；
- NocoDB：UIDT 类型；关联用 LinkToAnotherRecord。

## 注意

- 通用公式不是任何引擎原生语法，必须改写；
- 关联字段依赖目标表，不能单独导入；
- 生成 schema 不等于建表成功；真实写入要另走凭据/API/读回。
