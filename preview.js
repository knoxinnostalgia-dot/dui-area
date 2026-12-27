'use strict'
// Synthetic transactions for the isolated walkthrough. Reports always use POS records.
function sampleShop(){
  const s=POS.read(null,true),cart=s.cart
  s.products.forEach((p,i)=>{p.unitCost=Math.round(p.price*(0.45+i%4*.05));p.stock+=8})
  s.products[3].stock=4
  s.products[6].stock=3
  const volumes=[3,2,4,3,5,2,4,4,6,3,5,4,7,5]
  volumes.forEach((count,i)=>{
    const when=new Date()
    when.setDate(when.getDate()-13+i)
    for(let j=0;j<count;j++){
      const p=s.products[[0,1,2,4,5,7,8,9,10,11,12,13,14,15][(i*3+j*5)%14]]
      s.cart=POS.emptyCart()
      POS.adjust(s,p.id,1)
      const sale=POS.checkout(s,j%2?'Card':'Mobile wallet',0)
      const time=i===13?new Date(Date.now()-(count-j)*1000):new Date(when.getFullYear(),when.getMonth(),when.getDate(),10+j)
      sale.createdAt=s.stockMovements[0].createdAt=time.toISOString()
    }
  })
  s.cart=cart
  Operations.command(s,'expense',{amount:6500,category:'Transport',note:'Courier'})
  return s
}
