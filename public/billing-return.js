async function check(){
 const status=document.querySelector('#billing-result'),link=document.querySelector('#return-link');
 try{
  const id=new URL(location.href).searchParams.get('application');
  const token=sessionStorage.getItem('epilogue-billing-'+id);
  if(!token)throw Error('Return using your private submission link to check card setup. This browser does not have that link saved.');
  link.href='/next-steps#'+id+'.'+token;link.textContent='Return to your submission';
  const response=await fetch('/api/billing/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,token})});
  const result=await response.json();if(!response.ok)throw Error(result.error);
  status.textContent=result.status==='ready'?'Your test card is saved. No payment has been charged and no share sale has occurred.':result.status==='expired'?'Your test checkout expired. Return to your submission to start again.':'Card setup is not complete. You can return to your submission and retry.';
 }catch(error){status.textContent=error.message;}
}
check();
