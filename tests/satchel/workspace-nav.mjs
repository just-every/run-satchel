// The staff workspace groups its sections and, within Matters and Time & bills, its views.
// On a phone the sections beyond the first two sit behind All sections and each view picker is a select.
export async function section(page,name){
 const nav=page.getByRole('navigation',{name:'Workspace'});
 await nav.waitFor();
 const button=nav.getByRole('button',{name,exact:true});
 if(await nav.getByRole('button',{name:'All sections',exact:true}).isVisible()&&!await button.first().isVisible()){
  await nav.getByRole('button',{name:'All sections',exact:true}).click();
  await nav.getByRole('dialog',{name:'All sections'}).getByRole('button',{name,exact:true}).click();
 }else await button.click();
}
export async function view(page,name){
 const group=page.locator('.view-switch');
 await group.waitFor();
 const button=group.getByRole('button',{name,exact:true});
 if(await button.count())await button.click();
 else await group.getByRole('combobox').selectOption(name);
 await page.getByRole('heading',{level:1}).waitFor();
}
// Disclosures such as Matter access and Prepare bill from all unbilled work start closed.
export async function expand(scope,summary){
 const label=scope.locator('summary',{hasText:summary}).first();
 await label.waitFor();
 if(!await label.evaluate(node=>node.parentElement.open))await label.click();
}
