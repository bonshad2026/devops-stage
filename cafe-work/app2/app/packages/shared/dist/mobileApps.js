import{z as m}from"zod";const e=m.enum(["customer","management"]),t=m.object({version:m.string().trim().min(1).max(40)});export{e as mobileAppSlotSchema,t as mobileAppUploadSchema};
